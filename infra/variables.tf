variable "project_name" {
  description = "Prefix for resource names."
  type        = string
  default     = "cloudduel"
}

variable "aws_region" {
  description = "AWS region for all AWS resources."
  type        = string
  default     = "eu-north-1" # Stockholm
}

variable "alert_email" {
  description = "Email address that receives monitoring alerts. Set it in terraform.tfvars (git-ignored)."
  type        = string

  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.alert_email))
    error_message = "alert_email must be an email address."
  }
}

variable "aws_lambda_memory_mb" {
  description = "Lambda memory (CPU scales with it). 2048 MB matches the Azure Functions instance size, for a fair comparison."
  type        = number
  default     = 2048
}

variable "api_rate_limit" {
  description = "Maximum steady requests per second accepted by each provider's API. Caps cost if the URL is abused."
  type        = number
  default     = 100
}

variable "api_burst_limit" {
  description = "Short bursts above the steady rate that the API accepts."
  type        = number
  default     = 200
}
