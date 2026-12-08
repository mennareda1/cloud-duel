output "aws_api_url" {
  description = "Public HTTPS address of the AWS API (test with /api/health)."
  value       = module.aws_app.api_url
}

output "aws_dashboard_url" {
  description = "CloudWatch dashboard in the AWS Console."
  value       = module.aws_app.dashboard_url
}

output "aws_lambda_function" {
  value = module.aws_app.lambda_function_name
}

output "aws_dynamodb_table" {
  value = module.aws_app.table_name
}

output "azure_api_url" {
  description = "Public HTTPS address of the Azure API (test with /api/health)."
  value       = module.azure_app.api_url
}

output "azure_function_app" {
  value = module.azure_app.function_app_name
}

output "azure_app_insights_url" {
  value = module.azure_app.app_insights_url
}

output "azure_cosmos_account" {
  value = module.azure_app.cosmos_account_name
}

output "aws_sync_function" {
  value = module.aws_app.sync_function_name
}
