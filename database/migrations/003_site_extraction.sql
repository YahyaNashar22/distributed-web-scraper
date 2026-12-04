ALTER TABLE sites
    ADD COLUMN content_selector TEXT NOT NULL DEFAULT 'main, article, .mw-parser-output, body',
    ADD COLUMN field_selectors JSONB NOT NULL DEFAULT '{}',
    ADD COLUMN link_pattern TEXT,
    ADD COLUMN ready_selector TEXT NOT NULL DEFAULT 'h1';
