-- #222. Nullable waiver. Existing rows are not rewritten.
-- Already-expired countdowns are archived by the scheduler on the next tick
-- (archived_at only). That is not a data migration.
--
-- D3 (not executed; needs Pablo's OK before any production data rewrite):
-- there is no UPDATE here. To undo automatic archives, see the pull request.
-- Do not run a backfill in this migration.
ALTER TABLE "countdowns" ADD COLUMN "auto_archive_waived_date" DATE;
