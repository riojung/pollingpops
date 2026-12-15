-- A terminal question image denial seals its request even if the asset later becomes clean.
ALTER TABLE round_import_receipts ADD COLUMN denial_code text CHECK (
  denial_code IS NULL OR (quiz_id IS NULL AND denial_code = 'ROUND_QUESTION_IMAGE_UNAVAILABLE')
);
