# Credentials are NOT written here. The AWS provider uses the login from
# `aws login` (stored in your user profile, outside this project).
provider "aws" {
  region = var.aws_region

  # Every AWS resource gets these tags, so CloudDuel's costs can be filtered
  # in Cost Explorer and nothing is mistaken for another project's resource.
  default_tags {
    tags = {
      Project   = var.project_name
      ManagedBy = "terraform"
    }
  }
}

# Uses your `az login` session. Only the subscription ID is configured here.
provider "azurerm" {
  subscription_id = var.azure_subscription_id

  # The needed resource providers were registered once by hand (with approval);
  # Terraform must not register anything else on this shared subscription.
  resource_provider_registrations = "none"

  features {
    key_vault {
      purge_soft_delete_on_destroy    = true # destroy removes the vault completely
      recover_soft_deleted_key_vaults = true
    }
    resource_group {
      prevent_deletion_if_contains_resources = true # extra safety for the shared "cloud" group
    }
  }
}
