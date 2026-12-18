-- ==============================================================================
-- Migration 296: Align Document Bucket Size Limits with Client Upload Ceiling
--
-- Cross-platform DOC_UPLOAD.maxBytes in @reachinternational/utils is 2,500,000
-- bytes (~2.5 MB). Previously doc_staging (1 MB) and user_files (2 MB) could
-- reject valid compressed documents between 1 MB and 2.5 MB during staging or
-- final transfer. Raises both private buckets to 3 MiB (3,145,728 bytes) while
-- preserving all existing bucket privacy, MIME restrictions, and RLS policies.
-- ==============================================================================

BEGIN;

UPDATE storage.buckets
SET file_size_limit = 3145728 -- 3 MiB (comfortably covers 2.5 MB DOC_UPLOAD.maxBytes)
WHERE id IN ('doc_staging', 'user_files')
  AND (file_size_limit IS NULL OR file_size_limit < 3145728);

COMMIT;
