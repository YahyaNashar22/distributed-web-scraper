CREATE OR REPLACE FUNCTION publish_rag_job() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO outbox_events(event_type,payload)
    VALUES ('rag.job.created', jsonb_build_object('taskId',NEW.id,'priority',
      CASE WHEN NEW.payload->>'kind' IN ('ask','search','grade') THEN 1
           WHEN NEW.payload->>'kind'='index' THEN 2
           WHEN NEW.payload->>'kind'='embed' THEN 3 ELSE 5 END));
    RETURN NEW;
END $$;
