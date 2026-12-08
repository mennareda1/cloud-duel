# Cosmos DB for NoSQL, free tier: 1000 RU/s and 25 GB at no cost.
# Only ONE free-tier account is allowed per subscription.
resource "azurerm_cosmosdb_account" "main" {
  name                = "${var.name}-cosmos-${local.suffix}"
  resource_group_name = local.rg
  location            = var.location
  offer_type          = "Standard"
  kind                = "GlobalDocumentDB"
  free_tier_enabled   = true

  # Strong consistency: a read always sees the latest write, even from another
  # Function instance (so a student always sees their own vote). In a
  # single-region account this costs nothing extra except 2x RU per read.
  consistency_policy {
    consistency_level = "Strong"
  }

  geo_location {
    location          = var.location
    failover_priority = 0
  }

  # Security: no account keys at all. Only Microsoft Entra identities with a
  # data-plane role (our Function's managed identity) can read or write.
  local_authentication_enabled       = false
  access_key_metadata_writes_enabled = false
  minimal_tls_version                = "Tls12"
  # Encryption at rest is always on (Microsoft-managed keys, no extra cost).

  tags = local.tags
}

resource "azurerm_cosmosdb_sql_database" "main" {
  name                = var.name
  resource_group_name = local.rg
  account_name        = azurerm_cosmosdb_account.main.name
  throughput          = var.cosmos_throughput # shared by all containers; within the free tier
}

# Must match app/storage/cosmos/src/cosmos-repository.ts.
resource "azurerm_cosmosdb_sql_container" "items" {
  name                = "items"
  resource_group_name = local.rg
  account_name        = azurerm_cosmosdb_account.main.name
  database_name       = azurerm_cosmosdb_sql_database.main.name
  partition_key_paths = ["/pk"]
}

# Bookmark of the change-feed trigger (Azure -> AWS sync): which changes were
# already sent. Partition key /id is what the Functions trigger requires.
# Shares the database's free throughput, so it adds no cost.
resource "azurerm_cosmosdb_sql_container" "leases" {
  name                = "leases"
  resource_group_name = local.rg
  account_name        = azurerm_cosmosdb_account.main.name
  database_name       = azurerm_cosmosdb_sql_database.main.name
  partition_key_paths = ["/id"]
}

# Built-in "Cosmos DB Built-in Data Contributor": read/write items only
# (cannot delete the database or change settings), on this database only.
resource "azurerm_cosmosdb_sql_role_assignment" "func" {
  resource_group_name = local.rg
  account_name        = azurerm_cosmosdb_account.main.name
  role_definition_id  = "${azurerm_cosmosdb_account.main.id}/sqlRoleDefinitions/00000000-0000-0000-0000-000000000002"
  principal_id        = azurerm_user_assigned_identity.func.principal_id
  scope               = "${azurerm_cosmosdb_account.main.id}/dbs/${azurerm_cosmosdb_sql_database.main.name}"
}
