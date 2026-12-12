CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;

CREATE TABLE rag_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payload JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','completed','failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    result JSONB,
    last_error TEXT,
    created_by UUID REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ
);
CREATE INDEX rag_jobs_pending ON rag_jobs(created_at) WHERE status IN ('pending','processing','failed');

-- All AI jobs use the same durable outbox contract as crawl jobs.
CREATE FUNCTION publish_rag_job() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO outbox_events(event_type,payload)
    VALUES ('rag.job.created', jsonb_build_object('taskId',NEW.id,'priority',CASE WHEN NEW.payload->>'kind' IN ('ask','search') THEN 1 WHEN NEW.payload->>'kind'='index' THEN 2 WHEN NEW.payload->>'kind'='embed' THEN 3 ELSE 5 END));
    RETURN NEW;
END $$;
CREATE TRIGGER rag_job_created AFTER INSERT ON rag_jobs FOR EACH ROW EXECUTE FUNCTION publish_rag_job();

CREATE TABLE rag_indexes (
    page_id UUID NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    profile TEXT NOT NULL CHECK (profile IN ('compact','balanced')),
    version_id UUID NOT NULL REFERENCES document_versions(id),
    graph_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY(page_id,profile)
);
CREATE TABLE rag_chunks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    version_id UUID NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
    profile TEXT NOT NULL CHECK (profile IN ('compact','balanced')),
    ordinal INTEGER NOT NULL,
    text TEXT NOT NULL,
    heading_path JSONB NOT NULL,
    content_hash CHAR(64) NOT NULL,
    embedding_model TEXT,
    graph_model TEXT,
    search_vector TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple',text)) STORED,
    UNIQUE(version_id,profile,ordinal)
);
CREATE INDEX rag_chunks_search ON rag_chunks USING GIN(search_vector);
CREATE INDEX rag_chunks_version ON rag_chunks(version_id,profile);
CREATE TABLE rag_embedding_cache (
    model TEXT NOT NULL,
    content_hash CHAR(64) NOT NULL,
    embedding public.vector(1024) NOT NULL,
    PRIMARY KEY(model,content_hash)
);
CREATE INDEX rag_embedding_hnsw ON rag_embedding_cache USING hnsw(embedding public.vector_cosine_ops);
CREATE TABLE rag_extraction_cache (
    model TEXT NOT NULL,
    content_hash CHAR(64) NOT NULL,
    extraction JSONB NOT NULL,
    PRIMARY KEY(model,content_hash)
);
CREATE TABLE rag_model_usage (
    id BIGSERIAL PRIMARY KEY,
    job_id UUID NOT NULL REFERENCES rag_jobs(id),
    operation TEXT NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER NOT NULL,
    output_tokens INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    cost_usd NUMERIC NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE kg_nodes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    type TEXT NOT NULL CHECK (type IN ('Champion','Ability','Item','Stat','Role','Region','Mechanic')),
    key TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL
);
CREATE TABLE kg_aliases (
    node_id UUID NOT NULL REFERENCES kg_nodes(id) ON DELETE CASCADE,
    alias TEXT NOT NULL,
    normalized TEXT NOT NULL,
    PRIMARY KEY(node_id,alias)
);
CREATE INDEX kg_alias_normalized ON kg_aliases(normalized);
CREATE TABLE kg_edges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    type TEXT NOT NULL CHECK (type IN ('HAS_ABILITY','HAS_ROLE','BUILDS_FROM','GRANTS_STAT','HAS_EFFECT','FROM_REGION','RELATED_TO')),
    source_id UUID NOT NULL REFERENCES kg_nodes(id) ON DELETE CASCADE,
    target_id UUID NOT NULL REFERENCES kg_nodes(id) ON DELETE CASCADE,
    properties JSONB NOT NULL DEFAULT '{}',
    UNIQUE(type,source_id,target_id,properties)
);
CREATE INDEX kg_edges_source ON kg_edges(source_id,type);
CREATE INDEX kg_edges_target ON kg_edges(target_id,type);
CREATE TABLE kg_evidence (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    node_id UUID REFERENCES kg_nodes(id) ON DELETE CASCADE,
    edge_id UUID REFERENCES kg_edges(id) ON DELETE CASCADE,
    chunk_id UUID NOT NULL REFERENCES rag_chunks(id) ON DELETE CASCADE,
    span TEXT NOT NULL,
    CHECK ((node_id IS NULL) <> (edge_id IS NULL))
);
CREATE UNIQUE INDEX kg_node_evidence ON kg_evidence(node_id,chunk_id,span) WHERE node_id IS NOT NULL;
CREATE UNIQUE INDEX kg_edge_evidence ON kg_evidence(edge_id,chunk_id,span) WHERE edge_id IS NOT NULL;
CREATE INDEX kg_evidence_chunk ON kg_evidence(chunk_id);

-- Re-index only pages already enrolled. A new version immediately hides old chunks
-- through the current-version joins, even before its replacement job runs.
CREATE FUNCTION refresh_rag_page() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.current_version IS DISTINCT FROM OLD.current_version OR NEW.removed_at IS DISTINCT FROM OLD.removed_at THEN
        INSERT INTO rag_jobs(payload)
        SELECT jsonb_build_object('kind','index','pageId',NEW.id,'profile',profile,'graph',graph_enabled)
        FROM rag_indexes WHERE page_id=NEW.id;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER rag_page_changed AFTER UPDATE ON pages FOR EACH ROW EXECUTE FUNCTION refresh_rag_page();
