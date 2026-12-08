variable "name" {
  description = "Prefix for resource names."
  type        = string
}

variable "jwt_secret" {
  description = "Shared JWT signing secret (stored in SSM Parameter Store)."
  type        = string
  sensitive   = true
}

variable "alert_email" {
  description = "Receives CloudWatch alarm emails (via SNS)."
  type        = string
}

variable "lambda_bundle_path" {
  description = "Path to the bundled Lambda file (npm run build -w @cloudduel/aws-lambda)."
  type        = string

  validation {
    condition     = fileexists(var.lambda_bundle_path)
    error_message = "Lambda bundle not found. Build it first: npm run build:libs; npm run build -w @cloudduel/aws-lambda"
  }
}

variable "lambda_memory_mb" {
  type    = number
  default = 2048
}

variable "lambda_timeout_seconds" {
  type    = number
  default = 10
}

variable "log_retention_days" {
  description = "Logs older than this are deleted automatically (keeps storage cost near zero)."
  type        = number
  default     = 7
}

variable "api_rate_limit" {
  type    = number
  default = 100
}

variable "api_burst_limit" {
  type    = number
  default = 200
}

variable "sync_secret" {
  description = "Shared HMAC secret for the cross-cloud sync endpoint (stored in SSM)."
  type        = string
  sensitive   = true
}

variable "sync_target_url" {
  description = "Base URL of the OTHER cloud's API (Azure), where AWS-made changes are sent."
  type        = string
}
