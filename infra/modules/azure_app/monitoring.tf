# ---------- Alert: Function returns 5xx -> email ----------
resource "azurerm_monitor_action_group" "email" {
  name                = "${var.name}-alerts"
  resource_group_name = local.rg
  short_name          = "cloudduel"

  email_receiver {
    name                    = "owner"
    email_address           = var.alert_email
    use_common_alert_schema = true
  }
  tags = local.tags
}

# Fires when the Function App returns any 5xx error within 5 minutes,
# checked every minute. (Metric alert rules cost about $0.10 per month.)
# Flex Consumption apps do not publish the classic Http5xx site metric, so
# the alert watches Application Insights' request count, filtered to 5xx
# result codes (standard metric, counted before sampling).
resource "azurerm_monitor_metric_alert" "http5xx" {
  name                = "${var.name}-api-5xx-errors"
  resource_group_name = local.rg
  scopes              = [azurerm_application_insights.main.id]
  description         = "CloudDuel Azure API returned server errors (5xx). Check Application Insights."
  severity            = 2
  frequency           = "PT1M"
  window_size         = "PT5M"

  criteria {
    metric_namespace = "microsoft.insights/components"
    metric_name      = "requests/count"
    aggregation      = "Count"
    operator         = "GreaterThanOrEqual"
    threshold        = 1

    dimension {
      name     = "request/resultCode"
      operator = "Include"
      values   = ["500", "502", "503", "504"]
    }
  }

  action {
    action_group_id = azurerm_monitor_action_group.email.id
  }
  tags = local.tags
}

# ---------- Budget for CloudDuel's Azure resources ----------
# Earlier warnings than the existing "cloud-50usd" budget on this resource
# group (which is left untouched). Counts only resources tagged Project=cloudduel.
resource "azurerm_consumption_budget_resource_group" "cloudduel" {
  name              = "${var.name}-azure-monthly"
  resource_group_id = data.azurerm_resource_group.rg.id
  amount            = var.budget_amount
  time_grain        = "Monthly"

  time_period {
    start_date = var.budget_start_date
  }

  filter {
    tag {
      name   = "Project"
      values = [var.name]
    }
  }

  notification {
    enabled        = true
    threshold      = 25 # $5 of $20
    operator       = "GreaterThanOrEqualTo"
    threshold_type = "Actual"
    contact_emails = [var.alert_email]
  }

  notification {
    enabled        = true
    threshold      = 100
    operator       = "GreaterThanOrEqualTo"
    threshold_type = "Actual"
    contact_emails = [var.alert_email]
  }

  lifecycle {
    ignore_changes = [time_period] # start date is fixed once created
  }
}

# ---------- Dashboard ----------
# Azure's built-in dashboards for this app: Application Insights (requests,
# failures, response times) and the Function App's Metrics blade. The
# portal links are in the Terraform outputs.
