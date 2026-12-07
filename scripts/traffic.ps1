<#
.SYNOPSIS
  Sends steady API traffic and reports, every second, which provider answered and whether anything failed.

.DESCRIPTION
  Use it during a failover demo: run it in one terminal, stop a provider in another
  (locally: docker compose stop api-azure) and watch the traffic move with no failed requests.
  Works in Windows PowerShell 5.1 and PowerShell 7.

.EXAMPLE
  .\scripts\traffic.ps1                               # 10 requests/second for 60 seconds against localhost:3000
  .\scripts\traffic.ps1 -Seconds 120 -PerSecond 5 -BaseUrl https://cloudduel.example.workers.dev
#>
param(
  [string]$BaseUrl = 'http://localhost:3000',
  [int]$Seconds = 60,
  [int]$PerSecond = 10
)

$ErrorActionPreference = 'Stop'
$BaseUrl = $BaseUrl.TrimEnd('/')
$total = @{}; $failed = 0; $retried = 0; $sent = 0
$delayMs = [math]::Max(1, [int](1000 / $PerSecond))

Write-Host "Sending $PerSecond req/s to $BaseUrl/api/health for $Seconds s. Ctrl+C to stop.`n"
$end = (Get-Date).AddSeconds($Seconds)
while ((Get-Date) -lt $end) {
  $second = @{}; $secondFailed = 0
  $tickEnd = (Get-Date).AddSeconds(1)
  while ((Get-Date) -lt $tickEnd) {
    $sent++
    try {
      $r = Invoke-WebRequest "$BaseUrl/api/health" -UseBasicParsing -TimeoutSec 10
      $p = $r.Headers['X-Served-By']; if ($p -is [array]) { $p = $p[0] }
      if ($r.Headers['X-Edge-Retried'] -eq '1') { $retried++ }
      $second[$p] = 1 + [int]$second[$p]; $total[$p] = 1 + [int]$total[$p]
    } catch {
      $secondFailed++; $failed++
    }
    Start-Sleep -Milliseconds $delayMs
  }
  $parts = ($second.GetEnumerator() | Sort-Object Key | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join '  '
  $color = if ($secondFailed -gt 0) { 'Red' } else { 'Gray' }
  Write-Host ("{0:HH:mm:ss}  {1,-28} failed={2}" -f (Get-Date), $parts, $secondFailed) -ForegroundColor $color
}

Write-Host ''
Write-Host ('TOTAL sent={0}  {1}  retried={2}  failed={3}' -f $sent, (($total.GetEnumerator() | Sort-Object Key | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join '  '), $retried, $failed)
if ($failed -gt 0) { exit 1 }
