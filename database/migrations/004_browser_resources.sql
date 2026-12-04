ALTER TABLE sites ADD COLUMN resource_hosts TEXT[] NOT NULL DEFAULT '{}';
CREATE INDEX idx_outbox_task ON outbox_events ((payload->>'taskId'), created_at DESC);
