ALTER TABLE rag_extraction_cache ALTER COLUMN extraction DROP NOT NULL;
ALTER TABLE rag_extraction_cache ADD COLUMN rejection JSONB;
ALTER TABLE rag_extraction_cache ADD CONSTRAINT one_extraction_outcome
CHECK ((extraction IS NULL) <> (rejection IS NULL));
