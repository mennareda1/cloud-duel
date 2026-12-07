# ---------- Storage (required by Azure Functions) ----------
# Holds the uploaded code package and the Functions host's internal state.
resource "azurerm_storage_account" "func" {
  name                            = "${var.name}fn${local.suffix}" # 3-24 lowercase letters/digits
  resource_group_name             = local.rg
  location                        = var.location
  account_tier                    = "Standard"
  account_replication_type        = "LRS" # cheapest; encrypted at rest by default
  min_tls_version                 = "TLS1_2"
  https_traffic_only_enabled      = true
  allow_nested_items_to_be_public = false
  tags                            = local.tags
}

resource "azurerm_storage_container" "deploy" {
  name                  = "deployment"
  storage_account_id    = azurerm_storage_account.func.id
  container_access_type = "private"
}

# The Function's identity may use blobs in THIS storage account only.
resource "azurerm_role_assignment" "func_storage" {
  scope                = azurerm_storage_account.func.id
  role_definition_name = "Storage Blob Data Owner"
  principal_id         = azurerm_user_assigned_identity.func.principal_id
}

resource "time_sleep" "func_rbac" {
  depends_on = [
    azurerm_role_assignment.func_storage,
    azurerm_role_assignment.func_kv_secret,
    azurerm_cosmosdb_sql_role_assignment.func,
  ]
  create_duration = "60s"
}

# ---------- Function App (Flex Consumption: serverless, pay per use) ----------
resource "azurerm_service_plan" "func" {
  name                = "${var.name}-plan"
  resource_group_name = local.rg
  location            = var.location
  os_type             = "Linux"
  sku_name            = "FC1" # Flex Consumption
  tags                = local.tags
}

data "archive_file" "func" {
  type        = "zip"
  source_dir  = var.function_package_dir
  output_path = "${path.root}/.build/azure-function.zip"
}

resource "azurerm_function_app_flex_consumption" "api" {
  name                = "${var.name}-api-${local.suffix}"
  resource_group_name = local.rg
  location            = var.location
  service_plan_id     = azurerm_service_plan.func.id

  runtime_name           = "node"
  runtime_version        = "22"
  instance_memory_in_mb  = var.instance_memory_mb
  maximum_instance_count = var.maximum_instance_count

  storage_container_type            = "blobContainer"
  storage_container_endpoint        = "${azurerm_storage_account.func.primary_blob_endpoint}${azurerm_storage_container.deploy.name}"
  storage_authentication_type       = "UserAssignedIdentity"
  storage_user_assigned_identity_id = azurerm_user_assigned_identity.func.id

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.func.id]
  }

  https_only = true # plain HTTP is redirected to HTTPS

  site_config {
    application_insights_connection_string = azurerm_application_insights.main.connection_string
    minimum_tls_version                    = "1.2"
  }

  app_settings = {
    # Which identity the code (DefaultAzureCredential) should use.
    AZURE_CLIENT_ID = azurerm_user_assigned_identity.func.client_id
    # Functions host storage through the identity (no account key).
    AzureWebJobsStorage__accountName = azurerm_storage_account.func.name
    AzureWebJobsStorage__credential  = "managedidentity"
    AzureWebJobsStorage__clientId    = azurerm_user_assigned_identity.func.client_id
    # App settings: addresses and names only, never the secret itself.
    KEY_VAULT_URI    = azurerm_key_vault.main.vault_uri
    JWT_SECRET_NAME  = azurerm_key_vault_secret.jwt.name
    COSMOS_ENDPOINT  = azurerm_cosmosdb_account.main.endpoint
    COSMOS_DATABASE  = azurerm_cosmosdb_sql_database.main.name
    COSMOS_CONTAINER = azurerm_cosmosdb_sql_container.items.name
  }

  zip_deploy_file = data.archive_file.func.output_path

  tags       = local.tags
  depends_on = [time_sleep.func_rbac]
}
