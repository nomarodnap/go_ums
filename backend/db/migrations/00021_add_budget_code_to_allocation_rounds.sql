-- +goose Up
-- +goose StatementBegin
ALTER TABLE budget_allocation_rounds
    ADD COLUMN IF NOT EXISTS budget_code_id TEXT REFERENCES budget_codes(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS budget_code TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS budget_code_name TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS budget_allocation_rounds_code_idx
    ON budget_allocation_rounds (fiscal_year, budget_code);
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP INDEX IF EXISTS budget_allocation_rounds_code_idx;
ALTER TABLE budget_allocation_rounds
    DROP COLUMN IF EXISTS budget_code_name,
    DROP COLUMN IF EXISTS budget_code,
    DROP COLUMN IF EXISTS budget_code_id;
-- +goose StatementEnd
