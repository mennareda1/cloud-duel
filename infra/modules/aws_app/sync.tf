# ---------- Cross-cloud sync: AWS -> Azure (Phase 5) ----------
# DynamoDB Streams -> replicator Lambda -> Azure POST /api/internal/sync.
# Azure -> AWS is the mirror image in modules/azure_app (Cosmos DB change feed).

resource "aws_ssm_parameter" "sync_secret" {
  name        = "/${var.name}/sync-secret"
  description = "CloudDuel cross-cloud sync HMAC secret (shared with Azure)"
  type        = "SecureString"
  value       = var.sync_secret
}

resource "aws_iam_role" "sync" {
  name               = "${var.name}-sync-lambda"
  description        = "CloudDuel replicator: read the table's change stream, read the sync secret, write its own logs"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

data "aws_iam_policy_document" "sync_permissions" {
  statement {
    sid = "ReadTableStream"
    # What Lambda's stream poller needs; no access to the table's items themselves.
    actions   = ["dynamodb:DescribeStream", "dynamodb:GetRecords", "dynamodb:GetShardIterator", "dynamodb:ListStreams"]
    resources = [aws_dynamodb_table.main.stream_arn]
  }
  statement {
    sid       = "ReadSyncSecret"
    actions   = ["ssm:GetParameter"]
    resources = [aws_ssm_parameter.sync_secret.arn]
  }
  statement {
    sid       = "WriteOwnLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.sync.arn}:*"]
  }
}

resource "aws_iam_role_policy" "sync" {
  name   = "least-privilege"
  role   = aws_iam_role.sync.id
  policy = data.aws_iam_policy_document.sync_permissions.json
}

locals {
  sync_function_name = "${var.name}-sync"
}

resource "aws_cloudwatch_log_group" "sync" {
  name              = "/aws/lambda/${local.sync_function_name}"
  retention_in_days = var.log_retention_days
}

# Same code package as the API; a different entry point.
resource "aws_lambda_function" "sync" {
  function_name    = local.sync_function_name
  description      = "CloudDuel sync: DynamoDB Streams -> Azure"
  role             = aws_iam_role.sync.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.replicator"
  filename         = data.archive_file.lambda.output_path
  source_code_hash = data.archive_file.lambda.output_base64sha256
  memory_size      = 256 # only sends HTTP requests
  timeout          = 30

  environment {
    variables = {
      SYNC_TARGET_URL       = var.sync_target_url
      SYNC_SECRET_PARAMETER = aws_ssm_parameter.sync_secret.name
    }
  }

  depends_on = [aws_iam_role_policy.sync, aws_cloudwatch_log_group.sync]
}

resource "aws_lambda_event_source_mapping" "sync" {
  event_source_arn                   = aws_dynamodb_table.main.stream_arn
  function_name                      = aws_lambda_function.sync.arn
  starting_position                  = "LATEST"
  batch_size                         = 100
  maximum_batching_window_in_seconds = 1 # collect up to 1 s of changes per call
  bisect_batch_on_function_error     = true
  # If Azure is down: keep retrying until it is back (records stay in the
  # stream for up to 24 h), so the databases converge after the outage.
  maximum_retry_attempts        = -1
  maximum_record_age_in_seconds = -1

  # Only call the function for records made ON AWS (not lock items, not
  # records that arrived from Azure): fewer invocations, and no sync loops.
  filter_criteria {
    filter {
      pattern = jsonencode({ dynamodb = { NewImage = { originProvider = { S = ["aws"] } } } })
    }
  }
}

# Alert when the replicator fails (e.g. Azure unreachable or secret mismatch).
resource "aws_cloudwatch_metric_alarm" "sync_errors" {
  alarm_name          = "${var.name}-sync-errors"
  alarm_description   = "CloudDuel AWS->Azure sync failed. Check /aws/lambda/${local.sync_function_name} logs."
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = aws_lambda_function.sync.function_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alerts.arn]
  ok_actions          = [aws_sns_topic.alerts.arn]
}
