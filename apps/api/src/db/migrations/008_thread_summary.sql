-- ============================================================================
-- 008 — chat_threads.thread_summary
--
-- A 1-2 sentence LLM-generated summary of a thread, displayed in the
-- conversation history sidebar so the CSM can pick up an old conversation
-- without re-reading every turn.
--
-- Backfill strategy: NULL by default. The SSE stream auto-summarises a thread
-- once it accumulates more than 6 messages; older threads remain NULL until
-- they next receive a message or the user explicitly triggers
-- POST /api/v1/verakion/threads/:id/summarize.
-- ============================================================================

ALTER TABLE chat_threads
  ADD COLUMN IF NOT EXISTS thread_summary TEXT NULL;
