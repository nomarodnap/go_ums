CREATE INDEX IF NOT EXISTS utility_bills_dept_status_period_idx
    ON utility_bills (department_id, payment_status, billing_year, billing_month);
