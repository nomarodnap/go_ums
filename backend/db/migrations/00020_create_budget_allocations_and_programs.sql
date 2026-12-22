-- +goose Up
-- +goose StatementBegin
CREATE TABLE IF NOT EXISTS budget_programs (
    id TEXT PRIMARY KEY,
    program_type TEXT NOT NULL CHECK (program_type IN ('แผนงาน', 'โครงการ', 'กิจกรรม')),
    name TEXT NOT NULL UNIQUE,
    description TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS budget_programs_type_idx ON budget_programs (program_type, is_active);

CREATE TABLE IF NOT EXISTS budget_allocation_rounds (
    id TEXT PRIMARY KEY,
    fiscal_year INTEGER NOT NULL,
    round_name TEXT NOT NULL,
    source_filename TEXT NOT NULL DEFAULT '',
    total_amount NUMERIC(15, 2) NOT NULL DEFAULT 0,
    item_count INTEGER NOT NULL DEFAULT 0,
    created_by TEXT REFERENCES "user"(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (fiscal_year, round_name)
);

CREATE INDEX IF NOT EXISTS budget_allocation_rounds_fy_idx
    ON budget_allocation_rounds (fiscal_year DESC, created_at ASC);

CREATE TABLE IF NOT EXISTS budget_allocation_items (
    id TEXT PRIMARY KEY,
    round_id TEXT NOT NULL REFERENCES budget_allocation_rounds(id) ON DELETE CASCADE,
    fiscal_year INTEGER NOT NULL,
    target_type TEXT NOT NULL CHECK (target_type IN ('department', 'program')),
    department_id TEXT REFERENCES departments(id) ON DELETE CASCADE,
    program_id TEXT REFERENCES budget_programs(id) ON DELETE CASCADE,
    source_label TEXT NOT NULL,
    amount NUMERIC(15, 2) NOT NULL CHECK (amount > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (
        (target_type = 'department' AND department_id IS NOT NULL AND program_id IS NULL)
        OR (target_type = 'program' AND program_id IS NOT NULL AND department_id IS NULL)
    )
);

CREATE INDEX IF NOT EXISTS budget_allocation_items_round_idx
    ON budget_allocation_items (round_id);
CREATE INDEX IF NOT EXISTS budget_allocation_items_fy_dept_idx
    ON budget_allocation_items (fiscal_year, department_id)
    WHERE target_type = 'department';
CREATE INDEX IF NOT EXISTS budget_allocation_items_fy_prog_idx
    ON budget_allocation_items (fiscal_year, program_id)
    WHERE target_type = 'program';
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP TABLE IF EXISTS budget_allocation_items;
DROP TABLE IF EXISTS budget_allocation_rounds;
DROP TABLE IF EXISTS budget_programs;
-- +goose StatementEnd
