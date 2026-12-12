CREATE INDEX rag_delivery_lookup ON outbox_events((payload->>'taskId'),created_at DESC,id DESC)
WHERE event_type='rag.job.created';

CREATE TABLE rag_job_failures (
    id BIGSERIAL PRIMARY KEY,
    job_id UUID NOT NULL REFERENCES rag_jobs(id) ON DELETE CASCADE,
    attempt INTEGER NOT NULL,
    delivery_id UUID,
    reason TEXT NOT NULL,
    terminal BOOLEAN NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX rag_failures_job ON rag_job_failures(job_id,created_at);

-- Preserve existing terminal failures before operators retry them.
INSERT INTO rag_job_failures(job_id,attempt,reason,terminal)
SELECT id,attempts,last_error,TRUE FROM rag_jobs WHERE status='failed' AND last_error IS NOT NULL;
