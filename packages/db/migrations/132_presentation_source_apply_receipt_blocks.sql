-- Keep the ordered insertion result and reviewed hash beside the legacy mutation binding.
-- Older writers leave both fields null and their receipts can recover from retained draft history.
ALTER TABLE presentation_draft_mutations
  ADD COLUMN source_proposal_inserted_block_ids uuid[],
  ADD COLUMN source_proposal_hash text,
  ADD CONSTRAINT presentation_source_apply_receipt_blocks_valid CHECK (
    source_proposal_inserted_block_ids IS NULL OR (
      resulting_revision = expected_revision + 1
      AND array_ndims(source_proposal_inserted_block_ids) = 1
      AND cardinality(source_proposal_inserted_block_ids) BETWEEN 1 AND 200
      AND array_position(source_proposal_inserted_block_ids, NULL) IS NULL
    )
  ),
  ADD CONSTRAINT presentation_source_apply_receipt_hash_valid CHECK (
    source_proposal_hash IS NULL OR (
      source_proposal_inserted_block_ids IS NOT NULL
      AND source_proposal_hash ~ '^[a-f0-9]{64}$'
    )
  );
