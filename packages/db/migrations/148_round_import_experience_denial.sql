-- A receipt with no target records a terminal Round Experience denial for that request.
ALTER TABLE round_import_receipts ALTER COLUMN quiz_id DROP NOT NULL;
