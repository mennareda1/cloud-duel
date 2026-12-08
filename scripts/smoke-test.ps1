<#
.SYNOPSIS
  End-to-end smoke test of the CloudDuel API: runs a complete poll and checks every response.

.DESCRIPTION
  Works against any deployment: local Docker, AWS, Azure, or the Cloudflare entry point.
  Creates throw-away test users with unique emails. Works in Windows PowerShell 5.1 and PowerShell 7.

.EXAMPLE
  .\scripts\smoke-test.ps1
  .\scripts\smoke-test.ps1 -BaseUrl https://example.execute-api.us-east-1.amazonaws.com
#>
param(
  [string]$BaseUrl = 'http://localhost:3000'
)

$ErrorActionPreference = 'Stop'
$BaseUrl = $BaseUrl.TrimEnd('/')
$script:failures = 0
$script:servedBy = @{}
# Keeps cookies between requests, like a browser (the edge Worker pins each
# client to one cloud with a cookie, so a user reads their own writes).
$script:session = New-Object Microsoft.PowerShell.Commands.WebRequestSession

function Invoke-Api {
  param([string]$Method, [string]$Path, $Body = $null, [string]$Token = $null)
  $params = @{ Uri = "$BaseUrl$Path"; Method = $Method; UseBasicParsing = $true; TimeoutSec = 30; WebSession = $script:session }
  if ($Token) { $params.Headers = @{ Authorization = "Bearer $Token" } }
  if ($null -ne $Body) {
    $params.Body = [Text.Encoding]::UTF8.GetBytes(($Body | ConvertTo-Json -Depth 5 -Compress))
    $params.ContentType = 'application/json; charset=utf-8'
  }
  try {
    $r = Invoke-WebRequest @params
    $status = [int]$r.StatusCode; $content = $r.Content; $served = $r.Headers['X-Served-By']
  } catch {
    $resp = $_.Exception.Response
    if ($null -eq $resp) { throw }   # network error, not an HTTP error
    $status = [int]$resp.StatusCode; $content = $_.ErrorDetails.Message
    try { $served = $resp.Headers['X-Served-By'] } catch { $served = $null }
  }
  if ($served -is [array]) { $served = $served[0] }
  if ($served) { $script:servedBy[$served] = 1 + [int]$script:servedBy[$served] }
  $json = $null
  if ($content) { try { $json = $content | ConvertFrom-Json } catch { } }
  [pscustomobject]@{ Status = $status; Body = $json; ServedBy = $served }
}

function Assert-That([string]$Name, [bool]$Condition, [string]$Detail = '') {
  if ($Condition) { Write-Host "  PASS  $Name" -ForegroundColor Green }
  else { Write-Host "  FAIL  $Name $Detail" -ForegroundColor Red; $script:failures++ }
}

Write-Host "CloudDuel smoke test against $BaseUrl`n"
$run = [guid]::NewGuid().ToString('N').Substring(0, 8)

# 1. Health
$r = Invoke-Api GET '/api/health'
Assert-That 'health returns 200 with database ok' ($r.Status -eq 200 -and $r.Body.database -eq 'ok') "(status $($r.Status))"
Assert-That 'X-Served-By header present' ([bool]$r.ServedBy)

# 2. Accounts
$pw = 'smoke-password-123'
$lec = Invoke-Api POST '/api/auth/register' @{ email = "lec-$run@smoke.test"; password = $pw; name = 'Smoke Lecturer'; role = 'lecturer' }
Assert-That 'register lecturer -> 201' ($lec.Status -eq 201) "(status $($lec.Status))"
$s1 = Invoke-Api POST '/api/auth/register' @{ email = "s1-$run@smoke.test"; password = $pw; name = 'Student One'; role = 'student' }
$s2 = Invoke-Api POST '/api/auth/register' @{ email = "s2-$run@smoke.test"; password = $pw; name = 'Student Two'; role = 'student' }
Assert-That 'register two students -> 201' ($s1.Status -eq 201 -and $s2.Status -eq 201)
$dup = Invoke-Api POST '/api/auth/register' @{ email = "lec-$run@smoke.test"; password = $pw; name = 'Again'; role = 'lecturer' }
Assert-That 'duplicate email -> 409' ($dup.Status -eq 409) "(status $($dup.Status))"
$login = Invoke-Api POST '/api/auth/login' @{ email = "lec-$run@smoke.test"; password = $pw }
Assert-That 'login -> 200 with token' ($login.Status -eq 200 -and $login.Body.token)
$bad = Invoke-Api POST '/api/auth/login' @{ email = "lec-$run@smoke.test"; password = 'wrong-password' }
Assert-That 'wrong password -> 401' ($bad.Status -eq 401)
$tLec = $login.Body.token; $tS1 = $s1.Body.token; $tS2 = $s2.Body.token

# 3. Authorization
$r = Invoke-Api GET '/api/polls'
Assert-That 'no token -> 401' ($r.Status -eq 401)
$r = Invoke-Api POST '/api/polls' @{ question = 'Q?'; options = @('A', 'B') } $tS1
Assert-That 'student creating poll -> 403' ($r.Status -eq 403)

# 4. Poll lifecycle
$poll = Invoke-Api POST '/api/polls' @{ question = 'Which cloud wins?'; options = @('AWS', 'Azure', 'Tie') } $tLec
Assert-That 'lecturer creates poll -> 201 (draft)' ($poll.Status -eq 201 -and $poll.Body.status -eq 'draft')
$id = $poll.Body.id; $code = $poll.Body.code
$r = Invoke-Api GET "/api/join/$code" $null $tS1
Assert-That 'draft poll hidden from students -> 404' ($r.Status -eq 404)
$r = Invoke-Api POST "/api/polls/$id/status" @{ status = 'open' } $tLec
Assert-That 'open poll -> open' ($r.Status -eq 200 -and $r.Body.status -eq 'open')
$r = Invoke-Api GET "/api/join/$($code.ToLower())" $null $tS1
Assert-That 'student joins by code (any case)' ($r.Status -eq 200 -and $r.Body.id -eq $id)

# 5. Voting
$v1 = Invoke-Api POST "/api/polls/$id/votes" @{ optionId = 'o1' } $tS1
$v2 = Invoke-Api POST "/api/polls/$id/votes" @{ optionId = 'o2' } $tS2
Assert-That 'two students vote -> 200' ($v1.Status -eq 200 -and $v2.Status -eq 200)
$r = Invoke-Api POST "/api/polls/$id/votes" @{ optionId = 'o2' } $tS1
Assert-That 'student changes vote -> 200' ($r.Status -eq 200)
$r = Invoke-Api POST "/api/polls/$id/votes" @{ optionId = 'o1' } $tLec
Assert-That 'lecturer voting -> 403' ($r.Status -eq 403)
$res = Invoke-Api GET "/api/polls/$id/results" $null $tLec
$counts = ($res.Body.options | ForEach-Object { $_.votes }) -join ','
Assert-That 'results: 2 votes, counted once each (0,2,0)' ($res.Body.totalVotes -eq 2 -and $counts -eq '0,2,0') "(got total $($res.Body.totalVotes), counts $counts)"

# 6. Closing
$r = Invoke-Api POST "/api/polls/$id/status" @{ status = 'closed' } $tLec
Assert-That 'close poll -> closed' ($r.Body.status -eq 'closed')
$r = Invoke-Api POST "/api/polls/$id/votes" @{ optionId = 'o3' } $tS2
Assert-That 'vote on closed poll -> 409' ($r.Status -eq 409)

Write-Host ''
Write-Host ('Served by: ' + (($script:servedBy.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join ', '))
if ($script:failures -eq 0) { Write-Host 'ALL CHECKS PASSED' -ForegroundColor Green; exit 0 }
else { Write-Host "$($script:failures) CHECK(S) FAILED" -ForegroundColor Red; exit 1 }
