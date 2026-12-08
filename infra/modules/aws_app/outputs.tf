output "api_url" {
  value = trimsuffix(aws_apigatewayv2_stage.default.invoke_url, "/")
}

output "dashboard_url" {
  value = "https://${local.region}.console.aws.amazon.com/cloudwatch/home?region=${local.region}#dashboards/dashboard/${aws_cloudwatch_dashboard.main.dashboard_name}"
}

output "lambda_function_name" {
  value = aws_lambda_function.api.function_name
}

output "table_name" {
  value = aws_dynamodb_table.main.name
}

output "table_stream_arn" {
  value = aws_dynamodb_table.main.stream_arn
}

output "jwt_secret_parameter" {
  value = aws_ssm_parameter.jwt_secret.name
}

output "sync_function_name" {
  value = aws_lambda_function.sync.function_name
}
