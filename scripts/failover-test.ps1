<#
.SYNOPSIS
  Live failover test: makes AWS unavailable and checks that users of the
  public URL keep working through Azure, then restores AWS.

.DESCRIPTION
  1. Baseline: a client pinned to AWS (cookie cd_route=aws) is served by AWS.
  2. Outage: the API Lambda's reserved concurrency is set to 0 (AWS's
     "throttle" switch), so AWS answers 503 to every request.
  3. During the outage the script sends requests for -OutageSeconds as a
     user pinned to AWS (health checks, login, poll reads) and counts:
     answered (2xx/4xx), failed (5xx/network), served by which cloud,
     retried by the edge, and when the edge marked AWS unhealthy.
  4. Restore: concurrency limit removed (ALWAYS, even if the script fails),
     then the script waits until AWS is healthy again.
  Costs nothing. Needs a valid `aws login` session.

.EXAMPLE
  .\scripts\failover-test.ps1
#>
param(
  [string]$EdgeUrl = 'https://cloudduel.cloudduel.workers.dev',
  [string]$FunctionName = 'cloudduel-api',
  [string]$Region = 'eu-north-1',
  [int]$OutageSeconds = 60
)
$ErrorActionPreference = 'Stop'
$EdgeUrl = $EdgeUrl.TrimEnd('/')

# A browser-like cookie jar holding cd_route=aws: a user who was pinned to AWS.
# (The edge re-pins the user with a new cookie if it moves them.)
$script:session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$script:session.Cookies.Add((New-Object System.Net.Cookie('cd_route', 'aws', '/', ([Uri]$EdgeUrl).Host)))

function Invoke-Edge([string]$Method, [string]$Path, $Body = $null, [string]$Token = $null) {
  $headers = @{}
  if ($Token) { $headers.Authorization = "Bearer $Token" }
  $params = @{ Uri = "$EdgeUrl$Path"; Method = $Method; UseBasicParsing = $true; TimeoutSec = 30; Headers = $headers; WebSession = $script:session }
  if ($null -ne $Body) { $params.Body = ($Body | ConvertTo-Json -Compress); $params.ContentType = 'application/json' }
  $sw = [Diagnostics.Stopwatch]::StartNew()
  try {
    $r = Invoke-WebRequest @params
    $status = [int]$r.StatusCode; $h = $r.Headers; $content = $r.Content
  } catch {
    $resp = $_.Exception.Response
    if ($null -eq $resp) { return [pscustomobject]@{ Status = 0; ServedBy = 'none'; Retried = '0'; Ms = $sw.ElapsedMilliseconds; Body = $null } }
    $status = [int]$resp.StatusCode; $h = $resp.Headers; $content = $_.ErrorDetails.Message
  }
  $json = $null; if ($content) { try { $json = $content | ConvertFrom-Json } catch { } }
  [pscustomobject]@{ Status = $status; ServedBy = "$($h['x-served-by'])"; Retried = "$($h['x-edge-retried'])"; Ms = $sw.ElapsedMilliseconds; Body = $json }
}

function Get-AwsHealth { ((Invoke-WebRequest -UseBasicParsing "$EdgeUrl/edge/status").Content | ConvertFrom-Json).providers | Where-Object name -eq 'aws' }

# Setup: one lecturer account and poll to read during the outage.
$run = [guid]::NewGuid().ToString('N').Substring(0, 8)
$email = "failover-$run@uni.test"
$reg = Invoke-Edge POST '/api/auth/register' @{ email = $email; password = 'failover-pass-1'; name = 'Failover Test'; role = 'lecturer' }
$token = $reg.Body.token
$poll = (Invoke-Edge POST '/api/polls' @{ question = "Failover $run"; options = @('A', 'B') } $token).Body
Write-Host "Baseline: setup served by $($reg.ServedBy) (status $($reg.Status)); waiting 10 s so the sync copies the account to Azure"
Start-Sleep -Seconds 10
$base = Invoke-Edge GET '/api/health'
Write-Host "Baseline health: $($base.Status) served by $($base.ServedBy)`n"

$results = New-Object System.Collections.Generic.List[object]
$markedDownAfter = $null
try {
  Write-Host "OUTAGE: setting $FunctionName reserved concurrency to 0 (AWS now answers 503)"
  aws lambda put-function-concurrency --function-name $FunctionName --reserved-concurrent-executions 0 --region $Region --output text | Out-Null
  $outage = [Diagnostics.Stopwatch]::StartNew()
  $i = 0
  while ($outage.Elapsed.TotalSeconds -lt $OutageSeconds) {
    $i++
    $r = switch ($i % 3) {
      0 { Invoke-Edge GET '/api/health' }
      1 { Invoke-Edge POST '/api/auth/login' @{ email = $email; password = 'failover-pass-1' } }
      2 { Invoke-Edge GET "/api/polls/$($poll.id)" $null $token }
    }
    $r | Add-Member -NotePropertyName At -NotePropertyValue ([math]::Round($outage.Elapsed.TotalSeconds, 1))
    $results.Add($r)
    if (-not $markedDownAfter -and -not (Get-AwsHealth).healthy) { $markedDownAfter = [math]::Round($outage.Elapsed.TotalSeconds, 1) }
    Start-Sleep -Milliseconds 500
  }
} finally {
  Write-Host "RESTORE: removing the concurrency limit"
  aws lambda delete-function-concurrency --function-name $FunctionName --region $Region
}

$sw = [Diagnostics.Stopwatch]::StartNew()
while ($sw.Elapsed.TotalSeconds -lt 120 -and -not (Get-AwsHealth).healthy) { Start-Sleep -Seconds 2 }
$recovered = (Get-AwsHealth).healthy

$answered = @($results | Where-Object { $_.Status -ge 200 -and $_.Status -lt 500 })
$failed = @($results | Where-Object { $_.Status -eq 0 -or $_.Status -ge 500 })
Write-Host "`nResults during the $OutageSeconds s AWS outage (user pinned to AWS):"
Write-Host "  requests sent:        $($results.Count)"
Write-Host "  answered (2xx/4xx):   $($answered.Count)"
Write-Host "  failed (5xx/network): $($failed.Count)$(if ($failed.Count) { '  at s: ' + (($failed | ForEach-Object { "$($_.At)($($_.Status))" }) -join ', ') })"
Write-Host "  served by:            $(($results | Group-Object ServedBy | ForEach-Object { "$($_.Name)=$($_.Count)" }) -join ', ')"
Write-Host "  retried by the edge:  $(@($results | Where-Object Retried -eq '1').Count)"
Write-Host "  AWS marked unhealthy: $(if ($markedDownAfter) { "after $markedDownAfter s" } else { 'not observed' })"
Write-Host "  latency ms (min/avg/max): $(($results | Measure-Object Ms -Minimum -Average -Maximum | ForEach-Object { '{0}/{1:N0}/{2}' -f $_.Minimum, $_.Average, $_.Maximum }))"
Write-Host "  user's cookie after the outage: $($script:session.Cookies.GetCookieHeader([Uri]$EdgeUrl))"
Write-Host "  AWS healthy again after restore: $recovered (after $([math]::Round($sw.Elapsed.TotalSeconds,1)) s)"
if ($failed.Count -eq 0 -and $recovered) { Write-Host 'FAILOVER TEST PASSED' -ForegroundColor Green; exit 0 }
Write-Host 'FAILOVER TEST: SEE FAILURES ABOVE' -ForegroundColor Yellow; exit 1
