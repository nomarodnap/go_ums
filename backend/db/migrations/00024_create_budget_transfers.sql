CREATE TABLE IF NOT EXISTS budget_transfers (
    id TEXT PRIMARY KEY,
    batch_id TEXT NOT NULL,
    fiscal_year INTEGER NOT NULL,
    budget_code TEXT NOT NULL,
    budget_code_name TEXT NOT NULL DEFAULT '',
    parent_department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    child_department_id TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    direction TEXT NOT NULL CHECK (direction IN ('ALLOCATE_TO_CHILD', 'RECALL_FROM_CHILD')),
    amount NUMERIC(15, 2) NOT NULL CHECK (amount > 0),
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'VOIDED')),
    created_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    voided_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
    voided_at TIMESTAMPTZ,
    void_reason TEXT NOT NULL DEFAULT '',
    CHECK (parent_department_id <> child_department_id)
);

CREATE INDEX IF NOT EXISTS budget_transfers_parent_scope_idx
    ON budget_transfers (fiscal_year, parent_department_id, budget_code, status);

CREATE INDEX IF NOT EXISTS budget_transfers_child_scope_idx
    ON budget_transfers (fiscal_year, child_department_id, budget_code, status);

CREATE INDEX IF NOT EXISTS budget_transfers_batch_idx
    ON budget_transfers (batch_id);
