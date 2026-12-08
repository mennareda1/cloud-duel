# ---------- Secret ----------
# The JWT secret, encrypted with the AWS-managed SSM key (alias/aws/ssm).
# Standard-tier parameters are free.
resource "aws_ssm_parameter" "jwt_secret" {
  name        = "/${var.name}/jwt-secret"
  description = "CloudDuel JWT signing secret (shared with Azure)"
  type        = "SecureString"
  value       = var.jwt_secret
}

# ---------- Permissions (least privilege) ----------
# The role the Lambda function runs as. Only the Lambda service may use it.
data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "lambda" {
  name               = "${var.name}-api-lambda"
  description        = "CloudDuel API: read/write its own table, read its own secret, write its own logs"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

# Exactly the actions the code uses, on exactly CloudDuel's resources.
data "aws_iam_policy_document" "lambda_permissions" {
  statement {
    sid = "TableReadWrite"
    # GetItem/PutItem/Query are what DynamoRepository sends; TransactWriteItems
    # is authorized through the PutItem permission on each item.
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query"]
    resources = [aws_dynamodb_table.main.arn, "${aws_dynamodb_table.main.arn}/index/*"]
  }
  statement {
    sid       = "ReadOwnSecrets"
    actions   = ["ssm:GetParameter"]
    resources = [aws_ssm_parameter.jwt_secret.arn, aws_ssm_parameter.sync_secret.arn]
    # Decrypting with the AWS-managed key alias/aws/ssm is allowed by that
    # key's own policy for calls made through SSM, so no kms:* is needed.
  }
  statement {
    sid       = "WriteOwnLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.lambda.arn}:*"]
  }
}

resource "aws_iam_role_policy" "lambda" {
  name   = "least-privilege"
  role   = aws_iam_role.lambda.id
  policy = data.aws_iam_policy_document.lambda_permissions.json
}

# ---------- Function ----------
locals {
  function_name = "${var.name}-api"
}

# Created by Terraform (not automatically by Lambda) so logs expire after a week
# and `terraform destroy` removes them.
resource "aws_cloudwatch_log_group" "lambda" {
  name              = "/aws/lambda/${local.function_name}"
  retention_in_days = var.log_retention_days
}

data "archive_file" "lambda" {
  type        = "zip"
  source_file = var.lambda_bundle_path
  output_path = "${path.root}/.build/aws-lambda.zip"
}

resource "aws_lambda_function" "api" {
  function_name    = local.function_name
  description      = "CloudDuel API (shared core + DynamoDB)"
  role             = aws_iam_role.lambda.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"] # Graviton: about 20% cheaper per second than x86
  handler          = "index.handler"
  filename         = data.archive_file.lambda.output_path
  source_code_hash = data.archive_file.lambda.output_base64sha256 # redeploys when the code changes
  memory_size      = var.lambda_memory_mb
  timeout          = var.lambda_timeout_seconds

  environment {
    variables = {
      DYNAMODB_TABLE        = aws_dynamodb_table.main.name
      JWT_SECRET_PARAMETER  = aws_ssm_parameter.jwt_secret.name # the name only, not the secret
      SYNC_SECRET_PARAMETER = aws_ssm_parameter.sync_secret.name
    }
  }

  depends_on = [aws_iam_role_policy.lambda, aws_cloudwatch_log_group.lambda]
}
