# CloudDuel root configuration: one shared secret, then one module per cloud.
# The Cloudflare Worker (edge/worker) is deployed with Wrangler.

# The JWT signing secret is shared by AWS and Azure, so a user who logged in
# through one cloud stays logged in after failover to the other.
# Terraform generates it once and stores it in its state file (git-ignored).
resource "random_password" "jwt_secret" {
  length  = 48
  special = false
}

# HMAC secret for the cloud-to-cloud sync endpoint (Phase 5). Only the two
# clouds know it; it is never sent to browsers.
resource "random_password" "sync_secret" {
  length  = 48
  special = false
}

# Each cloud sends the changes it made to the OTHER cloud's API.
module "aws_app" {
  source = "./modules/aws_app"

  name               = var.project_name
  jwt_secret         = random_password.jwt_secret.result
  alert_email        = var.alert_email
  lambda_bundle_path = "${path.root}/../app/adapters/aws-lambda/dist/lambda/index.mjs"
  lambda_memory_mb   = var.aws_lambda_memory_mb
  api_rate_limit     = var.api_rate_limit
  api_burst_limit    = var.api_burst_limit
  sync_secret        = random_password.sync_secret.result
  sync_target_url    = module.azure_app.api_url
}

module "azure_app" {
  source = "./modules/azure_app"

  name                 = var.project_name
  resource_group_name  = var.azure_resource_group
  location             = var.azure_location
  jwt_secret           = random_password.jwt_secret.result
  alert_email          = var.alert_email
  function_package_dir = "${path.root}/../app/adapters/azure-functions/dist/function"
  instance_memory_mb   = var.aws_lambda_memory_mb # same memory on both clouds
  budget_start_date    = formatdate("YYYY-MM-01'T'00:00:00Z", plantimestamp())
  sync_secret          = random_password.sync_secret.result
  sync_target_url      = module.aws_app.api_url
}
