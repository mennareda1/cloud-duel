output "api_url" {
  value = "https://${azurerm_function_app_flex_consumption.api.default_hostname}"
}

output "function_app_name" {
  value = azurerm_function_app_flex_consumption.api.name
}

output "cosmos_account_name" {
  value = azurerm_cosmosdb_account.main.name
}

output "cosmos_endpoint" {
  value = azurerm_cosmosdb_account.main.endpoint
}

output "key_vault_name" {
  value = azurerm_key_vault.main.name
}

output "app_insights_url" {
  value = "https://portal.azure.com/#resource${azurerm_application_insights.main.id}/overview"
}

output "function_identity_principal_id" {
  value = azurerm_user_assigned_identity.func.principal_id
}
