# Uploads the Azure Function code package (called by Terraform, terraform_data.func_code).
# Inputs (environment variables): RESOURCE_GROUP, FUNCTION_APP, ZIP_PATH
#
# Step 1: remove two settings the Terraform azurerm provider adds on its own
# (AzureWebJobsStorage and DEPLOYMENT_STORAGE_CONNECTION_STRING). They hold a
# storage-key connection string that did not work, and they override the
# keyless managed-identity settings (AzureWebJobsStorage__accountName/
# __credential/__clientId) that this project uses. Without this step the
# Functions host cannot reach its storage and every request fails with 500.
#
# Step 2: upload the zip, retrying because a new Flex Consumption app can
# need a few minutes before its deployment service accepts uploads.
$ErrorActionPreference = 'Continue'

Write-Host "Removing key-based storage settings from $env:FUNCTION_APP (identity is used instead)"
az functionapp config appsettings delete --resource-group $env:RESOURCE_GROUP --name $env:FUNCTION_APP `
  --setting-names AzureWebJobsStorage DEPLOYMENT_STORAGE_CONNECTION_STRING --output none
if ($LASTEXITCODE -ne 0) { Write-Error 'Could not update app settings'; exit 1 }

for ($attempt = 1; $attempt -le 5; $attempt++) {
  Write-Host "Deploying $env:ZIP_PATH to $env:FUNCTION_APP (attempt $attempt of 5)"
  az functionapp deployment source config-zip --resource-group $env:RESOURCE_GROUP --name $env:FUNCTION_APP --src $env:ZIP_PATH --output none
  if ($LASTEXITCODE -eq 0) { Write-Host 'Deployment succeeded'; exit 0 }
  Start-Sleep -Seconds 30
}
Write-Error 'Deployment failed after 5 attempts'
exit 1
