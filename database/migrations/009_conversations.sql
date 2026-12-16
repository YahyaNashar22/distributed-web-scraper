CREATE TABLE rag_conversations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX rag_conversations_owner ON rag_conversations(user_id,updated_at DESC);
ALTER TABLE rag_jobs ADD COLUMN conversation_id UUID REFERENCES rag_conversations(id) ON DELETE SET NULL;
ALTER TABLE rag_jobs ADD COLUMN stage TEXT NOT NULL DEFAULT 'queued';
CREATE INDEX rag_jobs_conversation ON rag_jobs(conversation_id,created_at,id) WHERE conversation_id IS NOT NULL;
CREATE UNIQUE INDEX rag_conversation_active ON rag_jobs(conversation_id)
    WHERE conversation_id IS NOT NULL AND status IN ('pending','processing');
