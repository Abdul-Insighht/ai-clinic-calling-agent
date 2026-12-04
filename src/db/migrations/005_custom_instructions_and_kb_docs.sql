ALTER TABLE aibitsol.businesses
  ADD COLUMN IF NOT EXISTS industry TEXT,
  ADD COLUMN IF NOT EXISTS custom_instructions TEXT;

CREATE TABLE IF NOT EXISTS aibitsol.knowledge_documents (
  id UUID PRIMARY KEY,
  business_id UUID NOT NULL REFERENCES aibitsol.businesses(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'text',
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_knowledge_docs_business
  ON aibitsol.knowledge_documents(business_id, created_at DESC);
