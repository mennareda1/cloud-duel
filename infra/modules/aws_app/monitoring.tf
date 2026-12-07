# ---------- Alerts: CloudWatch alarm -> SNS topic -> email ----------
resource "aws_sns_topic" "alerts" {
  name = "${var.name}-alerts"
  # Not KMS-encrypted on purpose: CloudWatch alarms cannot publish to a topic
  # encrypted with the AWS-managed SNS key, and a customer key costs $1/month.
}

# AWS emails a confirmation link; alerts arrive only after it is clicked.
resource "aws_sns_topic_subscription" "email" {
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

# Fires when the API returns any 5xx error (server error, database
# unreachable, Lambda crash) within one minute.
resource "aws_cloudwatch_metric_alarm" "api_5xx" {
  alarm_name          = "${var.name}-api-5xx-errors"
  alarm_description   = "CloudDuel AWS API returned server errors (5xx). Check the Lambda logs."
  namespace           = "AWS/ApiGateway"
  metric_name         = "5xx"
  dimensions          = { ApiId = aws_apigatewayv2_api.http.id }
  statistic           = "Sum"
  period              = 60
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching" # no traffic = OK
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
}

# Fires when Lambda rejects requests because the account's concurrency
# limit (10 on this account) is reached: the scaling ceiling.
resource "aws_cloudwatch_metric_alarm" "lambda_throttles" {
  alarm_name          = "${var.name}-lambda-throttles"
  alarm_description   = "CloudDuel Lambda hit its concurrency limit; requests were throttled."
  namespace           = "AWS/Lambda"
  metric_name         = "Throttles"
  dimensions          = { FunctionName = aws_lambda_function.api.function_name }
  statistic           = "Sum"
  period              = 60
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
}

# ---------- Dashboard ----------
data "aws_region" "current" {}

locals {
  region   = data.aws_region.current.region
  api_dims = ["ApiId", aws_apigatewayv2_api.http.id]
  fn_dims  = ["FunctionName", aws_lambda_function.api.function_name]
  tbl_dims = ["TableName", aws_dynamodb_table.main.name]

  widget = { type = "metric", width = 12, height = 6 }
}

resource "aws_cloudwatch_dashboard" "main" {
  dashboard_name = var.name
  dashboard_body = jsonencode({
    widgets = [
      merge(local.widget, { x = 0, y = 0, properties = {
        title = "API requests and errors (per minute)", region = local.region, stat = "Sum", period = 60, view = "timeSeries"
        metrics = [
          concat(["AWS/ApiGateway", "Count"], local.api_dims, [{ label = "Requests" }]),
          concat(["AWS/ApiGateway", "4xx"], local.api_dims, [{ label = "4xx (client errors)" }]),
          concat(["AWS/ApiGateway", "5xx"], local.api_dims, [{ label = "5xx (server errors)" }]),
        ]
      } }),
      merge(local.widget, { x = 12, y = 0, properties = {
        title = "API latency (ms)", region = local.region, period = 60, view = "timeSeries"
        metrics = [
          concat(["AWS/ApiGateway", "Latency"], local.api_dims, [{ stat = "p50", label = "p50" }]),
          concat(["AWS/ApiGateway", "Latency"], local.api_dims, [{ stat = "p95", label = "p95" }]),
          concat(["AWS/ApiGateway", "IntegrationLatency"], local.api_dims, [{ stat = "p95", label = "p95 inside Lambda" }]),
        ]
      } }),
      merge(local.widget, { x = 0, y = 6, properties = {
        title = "Lambda scaling: concurrent executions and throttles", region = local.region, period = 60, view = "timeSeries"
        metrics = [
          concat(["AWS/Lambda", "ConcurrentExecutions"], local.fn_dims, [{ stat = "Maximum", label = "Concurrent executions (max)" }]),
          concat(["AWS/Lambda", "Throttles"], local.fn_dims, [{ stat = "Sum", label = "Throttles" }]),
          concat(["AWS/Lambda", "Errors"], local.fn_dims, [{ stat = "Sum", label = "Errors" }]),
        ]
      } }),
      merge(local.widget, { x = 12, y = 6, properties = {
        title = "DynamoDB capacity used (per minute)", region = local.region, stat = "Sum", period = 60, view = "timeSeries"
        metrics = [
          concat(["AWS/DynamoDB", "ConsumedReadCapacityUnits"], local.tbl_dims, [{ label = "Read units" }]),
          concat(["AWS/DynamoDB", "ConsumedWriteCapacityUnits"], local.tbl_dims, [{ label = "Write units" }]),
        ]
      } }),
      { type = "alarm", x = 0, y = 12, width = 24, height = 3, properties = {
        title  = "Alarms"
        alarms = [aws_cloudwatch_metric_alarm.api_5xx.arn, aws_cloudwatch_metric_alarm.lambda_throttles.arn]
      } },
    ]
  })
}
