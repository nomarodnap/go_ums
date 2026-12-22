-- +goose Up
-- +goose StatementBegin
ALTER TABLE budget_programs DROP CONSTRAINT IF EXISTS budget_programs_program_type_check;
ALTER TABLE budget_programs
    ADD CONSTRAINT budget_programs_program_type_check
    CHECK (program_type IN ('แผนงาน', 'ผลผลิต', 'โครงการ', 'กิจกรรม'));
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
ALTER TABLE budget_programs DROP CONSTRAINT IF EXISTS budget_programs_program_type_check;
ALTER TABLE budget_programs
    ADD CONSTRAINT budget_programs_program_type_check
    CHECK (program_type IN ('แผนงาน', 'โครงการ', 'กิจกรรม'));
-- +goose StatementEnd
