-- +goose Up
-- +goose StatementBegin
ALTER TABLE budget_programs
    ADD COLUMN IF NOT EXISTS fiscal_year INTEGER NOT NULL DEFAULT 2570;

ALTER TABLE budget_programs DROP CONSTRAINT IF EXISTS budget_programs_name_key;
ALTER TABLE budget_programs DROP CONSTRAINT IF EXISTS budget_programs_fiscal_year_name_key;
ALTER TABLE budget_programs
    ADD CONSTRAINT budget_programs_fiscal_year_name_key UNIQUE (fiscal_year, name);

CREATE INDEX IF NOT EXISTS budget_programs_fy_type_idx
    ON budget_programs (fiscal_year DESC, program_type, is_active);
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
DROP INDEX IF EXISTS budget_programs_fy_type_idx;
ALTER TABLE budget_programs DROP CONSTRAINT IF EXISTS budget_programs_fiscal_year_name_key;
ALTER TABLE budget_programs ADD CONSTRAINT budget_programs_name_key UNIQUE (name);
ALTER TABLE budget_programs DROP COLUMN IF EXISTS fiscal_year;
-- +goose StatementEnd
