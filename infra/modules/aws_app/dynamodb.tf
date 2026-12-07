# One DynamoDB table holds users, polls and votes (single-table design).
# Must match app/storage/dynamodb/src/table.ts.
resource "aws_dynamodb_table" "main" {
  name         = var.name
  billing_mode = "PAY_PER_REQUEST" # on-demand: pay per request, nothing when idle
  hash_key     = "pk"
  range_key    = "sk"

  attribute {
    name = "pk"
    type = "S"
  }
  attribute {
    name = "sk"
    type = "S"
  }
  attribute {
    name = "gsi1pk"
    type = "S"
  }
  attribute {
    name = "gsi1sk"
    type = "S"
  }

  global_secondary_index {
    name            = "gsi1" # "polls by owner"
    projection_type = "ALL"
    key_schema {
      attribute_name = "gsi1pk"
      key_type       = "HASH"
    }
    key_schema {
      attribute_name = "gsi1sk"
      key_type       = "RANGE"
    }
  }

  # Change stream: feeds the background sync to Azure (Phase 5).
  stream_enabled   = true
  stream_view_type = "NEW_IMAGE"

  # Encryption at rest: always on in DynamoDB. With no
  # server_side_encryption block, AWS uses an AWS-owned key at no extra cost.

  # Off so `terraform destroy` can remove the table after the project.
  deletion_protection_enabled = false
}
