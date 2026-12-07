# Which Terraform version and which providers (plugins that talk to each
# cloud's API) this configuration needs. `terraform init` downloads them.
terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
    archive = {
      source  = "hashicorp/archive" # zips the Lambda bundle
      version = "~> 2.8"
    }
    random = {
      source  = "hashicorp/random" # generates the shared JWT secret
      version = "~> 3.9"
    }
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 5.16"
    }
    time = {
      source  = "hashicorp/time" # short waits for Azure role assignments to take effect
      version = "~> 0.14"
    }
  }

  # State is kept in a local file (infra/terraform.tfstate, git-ignored).
  # It records which real resources Terraform manages and contains the JWT
  # secret, so it must never be committed or shared.
}
