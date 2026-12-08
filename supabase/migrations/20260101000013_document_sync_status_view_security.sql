-- ============================================================
-- DOCUMENT public_sync_status AS REVIEWED security_definer
-- ============================================================
-- Supabase's linter (0010_security_definer_view) flags
-- public_sync_status because it runs as its owner rather than the
-- caller. This is intentional, not an oversight — see
-- 20260101000012_sync_status_public_view.sql for the original
-- rationale. Documenting the review here via COMMENT so the
-- decision is discoverable in the schema itself, not just in a
-- migration comment.
--
-- Do NOT set security_invoker = true on this view: sync_runs' RLS
-- denies anon entirely, so invoker mode would make the public
-- footer's "last synced" timestamp disappear for anonymous
-- visitors, which defeats the view's purpose.
--
-- Reviewed: the view returns only a single aggregate scalar
-- (max(finished_at) where status = 'success') and no columns from
-- sync_runs that could leak provider/scope/message/season details.

comment on view public_sync_status is
  'Intentionally security_definer: exposes a single aggregate (last successful sync timestamp) to anon/authenticated, bypassing sync_runs'' authenticated-only RLS by design. Reviewed 2026-01. Do not change to security_invoker (see migration 20260101000012).';
