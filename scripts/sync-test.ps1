<#
.SYNOPSIS
  End-to-end test of the cross-cloud database sync, in both directions.

.DESCRIPTION
  1. AWS -> Azure: a lecturer registers and opens a poll on AWS; the script
     waits until the same account can log in on Azure and the poll is found
     there by its join code.
  2. Azure -> AWS: a student registers and votes on Azure; the script waits
     until AWS shows the vote in the poll's results.
  3. Checks that the sync endpoint refuses unsigned requests (401).
  Reports the measured time each direction took. Creates throw-away users.

.EXAMPLE
  .\scripts\sync-test.ps1 -AwsUrl https://xxx.execute-api.eu-north-1.amazonaws.com -AzureUrl https://yyy.azurewebsites.net
#>
param(
  [Parameter(Mandatory)] [string]$AwsUrl,
  [Parameter(Mandatory)] [string]$AzureUrl,
  [int]$TimeoutSeconds = 120
)

$ErrorActionPreference = 'Stop'
$AwsUrl = $AwsUrl.TrimEnd('/'); $AzureUrl = $AzureUrl.TrimEnd('/')
$script:failures = 0

function Invoke-Api {
  param([string]$Base, [string]$Method, [string]$Path, $Body = $null, [string]$Token = $null)
  $params = @{ Uri = "$Base$Path"; Method = $Method; UseBasicParsing = $true; TimeoutSec = 30 }
  if ($Token) { $params.Headers = @{ Authorization = "Bearer $Token" } }
  if ($null -ne $Body) {
    $params.Body = [Text.Encoding]::UTF8.GetBytes(($Body | ConvertTo-Json -Depth 5 -Compress))
    $params.ContentType = 'application/json; charset=utf-8'
  }
  try {
    $r = Invoke-WebRequest @params; $status = [int]$r.StatusCode; $content = $r.Content
  } catch {
    $resp = $_.Exception.Response
    if ($null -eq $resp) { throw }
    $status = [int]$resp.StatusCode; $content = $_.ErrorDetails.Message
  }
  $json = $null
  if ($content) { try { $json = $content | ConvertFrom-Json } catch { } }
  [pscustomobject]@{ Status = $status; Body = $json }
}

function Assert-That([string]$Name, [bool]$Condition, [string]$Detail = '') {
  if ($Condition) { Write-Host "  PASS  $Name" -ForegroundColor Green }
  else { Write-Host "  FAIL  $Name $Detail" -ForegroundColor Red; $script:failures++ }
}

# Repeat $Check (a script block returning $true when done) once a second.
# Returns the seconds it took, or -1 on timeout.
function Wait-Until([scriptblock]$Check) {
  $sw = [Diagnostics.Stopwatch]::StartNew()
  while ($sw.Elapsed.TotalSeconds -lt $TimeoutSeconds) {
    if (& $Check) { return [math]::Round($sw.Elapsed.TotalSeconds, 1) }
    Start-Sleep -Milliseconds 1000
  }
  return -1
}

Write-Host "CloudDuel sync test`n  AWS:   $AwsUrl`n  Azure: $AzureUrl`n"
$run = [guid]::NewGuid().ToString('N').Substring(0, 8)
$pw = 'sync-password-123'

# ---------- 1. AWS -> Azure ----------
Write-Host 'AWS -> Azure'
$lecturerEmail = "sync-lecturer-$run@uni.test"
$r = Invoke-Api $AwsUrl POST '/api/auth/register' @{ email = $lecturerEmail; password = $pw; name = 'Sync Lecturer'; role = 'lecturer' }
Assert-That 'register lecturer on AWS -> 201' ($r.Status -eq 201)
$awsLecturer = $r.Body.token
$r = Invoke-Api $AwsUrl POST '/api/polls' @{ question = "Sync test $run"; options = @('Yes', 'No') } $awsLecturer
$pollId = $r.Body.id; $code = $r.Body.code
$r = Invoke-Api $AwsUrl POST "/api/polls/$pollId/status" @{ status = 'open' } $awsLecturer
Assert-That 'create and open poll on AWS' ($r.Status -eq 200 -and $r.Body.status -eq 'open')

$script:azureLecturer = $null
$t1 = Wait-Until { $x = Invoke-Api $AzureUrl POST '/api/auth/login' @{ email = $lecturerEmail; password = $pw }; if ($x.Status -eq 200) { $script:azureLecturer = $x.Body.token; $true } else { $false } }
Assert-That "lecturer can log in on Azure (after $t1 s)" ($t1 -ge 0)
$t2 = Wait-Until { $x = Invoke-Api $AzureUrl GET "/api/polls/$pollId" $null $script:azureLecturer; $x.Status -eq 200 -and $x.Body.status -eq 'open' }
Assert-That "open poll visible on Azure (after $t2 s more)" ($t2 -ge 0)

# ---------- 2. Azure -> AWS ----------
Write-Host "`nAzure -> AWS"
$r = Invoke-Api $AzureUrl POST '/api/auth/register' @{ email = "sync-student-$run@uni.test"; password = $pw; name = 'Sync Student'; role = 'student' }
Assert-That 'register student on Azure -> 201' ($r.Status -eq 201)
$azureStudent = $r.Body.token
$r = Invoke-Api $AzureUrl GET "/api/join/$code" $null $azureStudent
Assert-That 'student finds the AWS-made poll on Azure by code' ($r.Status -eq 200)
$optionId = $r.Body.options[0].id
$r = Invoke-Api $AzureUrl POST "/api/polls/$pollId/votes" @{ optionId = $optionId } $azureStudent
Assert-That 'student votes on Azure -> 200' ($r.Status -eq 200)

$t3 = Wait-Until { $x = Invoke-Api $AwsUrl GET "/api/polls/$pollId/results" $null $awsLecturer; $x.Status -eq 200 -and $x.Body.totalVotes -eq 1 }
Assert-That "vote counted in AWS results (after $t3 s)" ($t3 -ge 0)

# ---------- 3. Endpoint protection ----------
Write-Host "`nSync endpoint protection"
foreach ($base in @($AwsUrl, $AzureUrl)) {
  $r = Invoke-Api $base POST '/api/internal/sync' @{ changes = @() }
  Assert-That "unsigned sync request refused by $base -> 401" ($r.Status -eq 401) "(got $($r.Status))"
}

Write-Host ''
Write-Host "Measured sync delay: AWS->Azure user $t1 s, poll +$t2 s; Azure->AWS vote $t3 s (includes 1 s polling granularity)"
if ($script:failures -eq 0) { Write-Host 'ALL SYNC CHECKS PASSED' -ForegroundColor Green; exit 0 }
Write-Host "$($script:failures) CHECK(S) FAILED" -ForegroundColor Red; exit 1
