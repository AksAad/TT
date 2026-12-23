ALTER TABLE communication_jobs ADD COLUMN meeting_offer jsonb;
ALTER TABLE communication_jobs ADD COLUMN offer_until timestamptz;
CREATE INDEX active_meeting_offers ON communication_jobs(thread_id,offer_until)
  WHERE status='sent' AND offer_until IS NOT NULL;
