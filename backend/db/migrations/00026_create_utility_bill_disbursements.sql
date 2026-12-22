CREATE TABLE IF NOT EXISTS utility_bill_disbursements (
    id TEXT PRIMARY KEY,
    bill_id TEXT NOT NULL REFERENCES utility_bills(id) ON DELETE CASCADE,
    fund_source TEXT NOT NULL CHECK (
        fund_source IN ('งบประมาณ', 'เงินทุนหมุนเวียน', 'เงินนอกงบประมาณอื่นๆ', 'เงินสมทบ')
    ),
    payment_date TIMESTAMPTZ,
    cost_center_code TEXT,
    budget_code TEXT,
    payment_doc_number TEXT,
    doc_type TEXT,
    account_code TEXT,
    paid_amount NUMERIC(15, 2) NOT NULL CHECK (paid_amount > 0),
    attachment_direct_payment TEXT,
    attachment_ktb_report TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (bill_id, fund_source)
);

CREATE INDEX IF NOT EXISTS utility_bill_disbursements_bill_idx
    ON utility_bill_disbursements (bill_id, sort_order);

CREATE INDEX IF NOT EXISTS utility_bill_disbursements_budget_idx
    ON utility_bill_disbursements (budget_code, fund_source);
