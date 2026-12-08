<#
.SYNOPSIS
  Builds the frontend and deploys the Cloudflare Worker (the public entry point).

.DESCRIPTION
  Reads the AWS and Azure API URLs from Terraform's outputs, so the Worker
  always points at the deployed backends. Needs `npx wrangler login` once.
  The Worker runs on Cloudflare's free plan (100,000 requests per day).

.EXAMPLE
  .\scripts\deploy-edge.ps1
#>
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$awsUrl = (terraform -chdir=infra output -raw aws_api_url)
$azureUrl = (terraform -chdir=infra output -raw azure_api_url)
if (-not $awsUrl -or -not $azureUrl) { throw 'Could not read the API URLs from Terraform outputs' }
Write-Host "AWS:   $awsUrl"
Write-Host "Azure: $azureUrl"

Write-Host "`nBuilding the frontend..."
npm run build:libs | Out-Null
npm run build -w @cloudduel/frontend
if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed' }

Write-Host "`nDeploying the Worker..."
$env:WRANGLER_SEND_METRICS = 'false'
Set-Location (Join-Path $root 'edge/worker')
npx wrangler deploy --var "AWS_API_URL:$awsUrl" --var "AZURE_API_URL:$azureUrl"
if ($LASTEXITCODE -ne 0) { throw 'wrangler deploy failed' }
