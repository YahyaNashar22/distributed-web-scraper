CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT  NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin', 'viewer')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE sites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    hostname TEXT NOT NULL UNIQUE,
    seed_url TEXT NOT NULL,
    fetch_strategy TEXT NOT NULL CHECK (fetch_strategy IN ('http', 'browser')),
    requests_per_second NUMERIC NOT NULL DEFAULT 1 CHECK (requests_per_second > 0),
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE crawls (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id UUID NOT NULL REFERENCES sites(id),
    mode TEXT NOT NULL CHECK (mode IN ('full', 'incremental')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed', 'cancelled')),
    max_pages INTEGER NOT NULL CHECK (max_pages > 0),
    max_depth INTEGER NOT NULL CHECK (max_depth >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ
);

CREATE TABLE crawl_tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    crawl_id UUID NOT NULL REFERENCES crawls(id),
    normalized_url TEXT NOT NULL,
    depth INTEGER NOT NULL CHECK (depth >= 0),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'queued', 'processing', 'completed', 'failed', 'skipped')),
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    UNIQUE (crawl_id, normalized_url)
);

CREATE TABLE pages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    site_id UUID NOT NULL REFERENCES sites(id),
    normalized_url TEXT NOT NULL,
    current_version INTEGER NOT NULL DEFAULT 0 CHECK (current_version >= 0),
    etag TEXT,
    last_modified TEXT,
    last_fetched_at TIMESTAMPTZ,
    removed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (site_id, normalized_url)
);

CREATE TABLE document_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    page_id UUID NOT NULL REFERENCES pages(id),
    version INTEGER NOT NULL CHECK (version > 0),
    title TEXT NOT NULL,
    content_blocks JSONB NOT NULL CHECK (jsonb_typeof(content_blocks) = 'array'),
    extracted_fields JSONB NOT NULL DEFAULT '{}',
    plain_text TEXT NOT NULL,
    content_hash CHAR(64) NOT NULL,
    search_vector TSVECTOR GENERATED ALWAYS AS ( setweight(to_tsvector('english', title), 'A') || setweight(to_tsvector('english', plain_text), 'B')) STORED,
    crawled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (page_id, version)
);

CREATE TABLE raw_fetches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id UUID NOT NULL UNIQUE REFERENCES crawl_tasks(id),
    page_id UUID REFERENCES pages(id),
    status_code INTEGER NOT NULL CHECK (status_code BETWEEN 100 AND 599),
    html TEXT,
    headers JSONB NOT NULL DEFAULT '{}'::jsonb,
    duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE page_links (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    document_version_id UUID NOT NULL REFERENCES document_versions(id),
    target_url TEXT NOT NULL,
    link_text TEXT NOT NULL DEFAULT '',
    UNIQUE (document_version_id, target_url, link_text)
);

CREATE TABLE outbox_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type TEXT NOT NULL,
    payload JSONB NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    published_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE dead_letters (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id UUID NOT NULL REFERENCES crawl_tasks(id),
    url TEXT NOT NULL,
    last_error TEXT NOT NULL,
    attempts INTEGER NOT NULL,
    retried_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_documents_search ON document_versions USING GIN(search_vector);

CREATE INDEX idx_crawl_tasks_status ON crawl_tasks(crawl_id, status);

CREATE INDEX idx_crawls_site ON crawls(site_id, created_at DESC);

CREATE UNIQUE INDEX idx_one_active_crawl_per_site ON crawls(site_id) WHERE status IN ('pending', 'running');

CREATE INDEX idx_outbox_pending ON outbox_events(created_at) WHERE published_at IS NULL;

CREATE UNIQUE INDEX idx_dead_letters_open ON dead_letters(task_id) WHERE retried_at IS NULL;