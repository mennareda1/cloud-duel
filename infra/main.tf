# CloudDuel root configuration: one shared secret, then one module per cloud.
# Azure (modules/azure_app) and Cloudflare (modules/edge_cloudflare) are added
# in later phases.

# The JWT signing secret is shared by AWS and Azure, so a user who logged in
# through one cloud stays logged in after failover to the other.
# Terraform generates it once and stores it in its state file (git-ignored).
resource "random_password" "jwt_secret" {
  length  = 48
  special = false
}

module "aws_app" {
  source = "./modules/aws_app"

  name               = var.project_name
  jwt_secret         = random_password.jwt_secret.result
  alert_email        = var.alert_email
  lambda_bundle_path = "${path.root}/../app/adapters/aws-lambda/dist/lambda/index.mjs"
  lambda_memory_mb   = var.aws_lambda_memory_mb
  api_rate_limit     = var.api_rate_limit
  api_burst_limit    = var.api_burst_limit
}
