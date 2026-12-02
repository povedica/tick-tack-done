-- Schema rollback only. Rows already archived stay archived (archived_at).
-- The waiver column is unused after this drop. No countdown row is deleted.
ALTER TABLE "countdowns" DROP COLUMN "auto_archive_waived_date";
