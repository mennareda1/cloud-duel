variable "name" {
  description = "Prefix for resource names."
  type        = string
}

variable "resource_group_name" {
  description = "EXISTING resource group to deploy into. Terraform never creates or deletes it."
  type        = string
}

variable "location" {
  description = "Azure region for CloudDuel resources (may differ from the resource group's own region)."
  type        = string
}

variable "jwt_secret" {
  description = "Shared JWT signing secret (stored in Key Vault)."
  type        = string
  sensitive   = true
}

variable "alert_email" {
  type = string
}

variable "function_package_dir" {
  description = "Built Function App folder (npm run build -w @cloudduel/azure-functions)."
  type        = string

  validation {
    condition     = fileexists("${var.function_package_dir}/index.mjs")
    error_message = "Function bundle not found. Build it first: npm run build:libs; npm run build -w @cloudduel/azure-functions"
  }
}

variable "instance_memory_mb" {
  description = "Function instance memory. 2048 MB matches the Lambda memory, for a fair comparison."
  type        = number
  default     = 2048
}

variable "maximum_instance_count" {
  description = "Scale-out ceiling (also a cost ceiling)."
  type        = number
  default     = 10
}

variable "cosmos_throughput" {
  description = "Shared database throughput in RU/s. The free tier covers 1000 RU/s."
  type        = number
  default     = 1000
}

variable "budget_amount" {
  description = "Monthly budget (USD) for CloudDuel's Azure resources; alerts at 25% and 100%."
  type        = number
  default     = 20
}

variable "budget_start_date" {
  description = "First day of the current month, RFC3339 (budgets must start on the 1st)."
  type        = string
}

variable "sync_secret" {
  description = "Shared HMAC secret for the cross-cloud sync endpoint (stored in Key Vault)."
  type        = string
  sensitive   = true
}

variable "sync_target_url" {
  description = "Base URL of the OTHER cloud's API (AWS), where Azure-made changes are sent."
  type        = string
}
