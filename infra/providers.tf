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
