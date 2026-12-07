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
