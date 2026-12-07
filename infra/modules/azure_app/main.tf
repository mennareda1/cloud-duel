# CloudDuel on Azure. Everything goes into the EXISTING resource group
# (read with a data source, never created or deleted by Terraform).

data "azurerm_resource_group" "rg" {
  name = var.resource_group_name
}

data "azurerm_client_config" "current" {} # who is running Terraform (you, via az login)

# Several Azure names must be globally unique (they become web addresses).
resource "random_string" "suffix" {
  length  = 6
  special = false
  upper   = false
}

locals {
  rg     = data.azurerm_resource_group.rg.name
  suffix = random_string.suffix.result
  tags   = { Project = var.name, ManagedBy = "terraform" }
}

# ---------- Identity (least privilege) ----------
# One user-assigned managed identity for the Function App. It exists before
# the app, so its permissions are in place when the app first starts.
# No passwords or keys: Azure issues it short-lived tokens.
resource "azurerm_user_assigned_identity" "func" {
  name                = "${var.name}-func-id"
  resource_group_name = local.rg
  location            = var.location
  tags                = local.tags
}

# ---------- Monitoring workspace ----------
resource "azurerm_log_analytics_workspace" "main" {
  name                = "${var.name}-logs"
  resource_group_name = local.rg
  location            = var.location
  sku                 = "PerGB2018"
  retention_in_days   = 30  # retention up to 31 days is included in the price
  daily_quota_gb      = 0.1 # hard cap on log ingestion per day (cost guard)
  tags                = local.tags
}

resource "azurerm_application_insights" "main" {
  name                 = "${var.name}-appinsights"
  resource_group_name  = local.rg
  location             = var.location
  workspace_id         = azurerm_log_analytics_workspace.main.id
  application_type     = "Node.JS"
  daily_data_cap_in_gb = 0.1
  tags                 = local.tags
}
