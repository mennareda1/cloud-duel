# Key Vault holding the shared JWT secret.
resource "azurerm_key_vault" "main" {
  name                       = "${var.name}-kv-${local.suffix}"
  resource_group_name        = local.rg
  location                   = var.location
  tenant_id                  = data.azurerm_client_config.current.tenant_id
  sku_name                   = "standard"
  rbac_authorization_enabled = true # permissions through Azure roles (RBAC)
  soft_delete_retention_days = 7
  purge_protection_enabled   = false # lets `terraform destroy` remove it completely
  tags                       = local.tags
}

# You (the person running Terraform) may manage secrets in THIS vault, so
# Terraform can store the JWT secret.
resource "azurerm_role_assignment" "deployer_kv" {
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Secrets Officer"
  principal_id         = data.azurerm_client_config.current.object_id
}

# New role assignments take a short while to take effect.
resource "time_sleep" "kv_rbac" {
  depends_on      = [azurerm_role_assignment.deployer_kv]
  create_duration = "60s"
}

resource "azurerm_key_vault_secret" "jwt" {
  name         = "jwt-secret"
  value        = var.jwt_secret
  key_vault_id = azurerm_key_vault.main.id
  content_type = "CloudDuel JWT signing secret (shared with AWS)"
  depends_on   = [time_sleep.kv_rbac]
}

# The Function's identity may READ this ONE secret, nothing else in the vault.
resource "azurerm_role_assignment" "func_kv_secret" {
  scope                = azurerm_key_vault_secret.jwt.resource_versionless_id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.func.principal_id
}

# Cross-cloud sync HMAC secret (shared with AWS SSM). Read-only for the Function.
resource "azurerm_key_vault_secret" "sync" {
  name         = "sync-secret"
  value        = var.sync_secret
  key_vault_id = azurerm_key_vault.main.id
  content_type = "CloudDuel cross-cloud sync HMAC secret (shared with AWS)"
  depends_on   = [time_sleep.kv_rbac]
}

resource "azurerm_role_assignment" "func_kv_sync" {
  scope                = azurerm_key_vault_secret.sync.resource_versionless_id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.func.principal_id
}
