-- Phân loại các BSC cá nhân đã duyệt còn thiếu nhóm theo phân công hiện tại
-- của nhân viên trong cùng phòng ban với hồ sơ BSC.
WITH candidates AS (
  SELECT
    bsc."id",
    bsc."department_id",
    bsc."work_group_captured_at" AS old_captured_at,
    work_group."id" AS work_group_id,
    work_group."name" AS work_group_name
  FROM "employee_bsc" AS bsc
  JOIN "users" AS employee
    ON employee."id" = bsc."employee_id"
   AND employee."department_id" = bsc."department_id"
   AND employee."deleted_at" IS NULL
  JOIN "work_groups" AS work_group
    ON work_group."id" = employee."work_group_id"
   AND work_group."department_id" = bsc."department_id"
   AND work_group."archived_at" IS NULL
  WHERE bsc."evaluation_status" = 'APPROVED'
    AND bsc."work_group_snapshot_id" IS NULL
    AND bsc."work_group_snapshot_name" IS NULL
), updated AS (
  UPDATE "employee_bsc" AS bsc
  SET
    "work_group_snapshot_id" = candidates.work_group_id,
    "work_group_snapshot_name" = candidates.work_group_name,
    "work_group_captured_at" = COALESCE(bsc."work_group_captured_at", CURRENT_TIMESTAMP)
  FROM candidates
  WHERE bsc."id" = candidates."id"
    AND bsc."department_id" = candidates."department_id"
    AND bsc."evaluation_status" = 'APPROVED'
    AND bsc."work_group_snapshot_id" IS NULL
    AND bsc."work_group_snapshot_name" IS NULL
    AND bsc."work_group_captured_at" IS NOT DISTINCT FROM candidates.old_captured_at
  RETURNING
    bsc."id",
    bsc."cycle_id",
    bsc."department_id",
    bsc."work_group_snapshot_id",
    bsc."work_group_snapshot_name",
    bsc."work_group_captured_at",
    candidates.old_captured_at
)
INSERT INTO "audit_logs" ("module", "entity_type", "entity_id", "action", "old_data", "new_data")
SELECT
  'bsc',
  'employee_bsc',
  updated."id",
  'BSC_APPROVED_WORK_GROUP_BACKFILLED',
  jsonb_build_object(
    'workGroupId', NULL::uuid,
    'workGroupName', NULL::text,
    'capturedAt', updated.old_captured_at
  ),
  jsonb_build_object(
    'actorRole', 'SYSTEM',
    'source', '20261208170000_backfill_approved_employee_bsc_work_groups',
    'reason', 'Bổ sung nhóm công việc vào BSC cá nhân đã duyệt theo phân công hiện tại trong cùng phòng ban.',
    'cycleId', updated."cycle_id",
    'departmentId', updated."department_id",
    'workGroupId', updated."work_group_snapshot_id",
    'workGroupName', updated."work_group_snapshot_name",
    'capturedAt', updated."work_group_captured_at"
  )
FROM updated;
