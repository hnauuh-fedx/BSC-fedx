CREATE TABLE "work_groups" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "department_id" UUID NOT NULL,
  "name" VARCHAR(100) NOT NULL,
  "name_key" VARCHAR(150) NOT NULL,
  "archived_at" TIMESTAMPTZ(6),
  CONSTRAINT "work_groups_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "work_groups_id_department_uq" UNIQUE ("id", "department_id"),
  CONSTRAINT "work_groups_department_fk" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
);

CREATE INDEX "work_groups_department_active_idx" ON "work_groups"("department_id", "archived_at");
CREATE UNIQUE INDEX "work_groups_active_name_uq" ON "work_groups"("department_id", "name_key") WHERE "archived_at" IS NULL;

ALTER TABLE "users"
  ADD COLUMN "work_group_id" UUID,
  ADD CONSTRAINT "users_work_group_department_fk" FOREIGN KEY ("work_group_id", "department_id")
    REFERENCES "work_groups"("id", "department_id") ON DELETE NO ACTION ON UPDATE NO ACTION;
CREATE INDEX "users_work_group_idx" ON "users"("work_group_id");

ALTER TABLE "employee_bsc"
  ADD COLUMN "work_group_snapshot_id" UUID,
  ADD COLUMN "work_group_snapshot_name" VARCHAR(100),
  ADD COLUMN "work_group_captured_at" TIMESTAMPTZ(6);
CREATE INDEX "employee_bsc_work_group_snapshot_idx" ON "employee_bsc"("work_group_snapshot_id");

-- Existing approvals predate reliable group data. Record the capture boundary
-- without assigning their historical BSC to the employee's current group.
WITH first_evaluation_approval AS (
  SELECT "employee_bsc_id", MIN("reviewed_at") AS "approved_at"
  FROM "bsc_reviews"
  WHERE "stage" = 'EVALUATION' AND "action" = 'APPROVE'
  GROUP BY "employee_bsc_id"
)
UPDATE "employee_bsc" AS b
SET "work_group_captured_at" = approval."approved_at"
FROM first_evaluation_approval AS approval
WHERE b."id" = approval."employee_bsc_id";

UPDATE "employee_bsc"
SET "work_group_captured_at" = COALESCE("evaluation_approved_at", "updated_at")
WHERE "evaluation_status" = 'APPROVED' AND "work_group_captured_at" IS NULL;

INSERT INTO "work_groups" ("department_id", "name", "name_key")
SELECT d."id", g."name", g."name_key"
FROM "departments" AS d
CROSS JOIN (VALUES ('Sale', 'sale'), ('Marketing', 'marketing')) AS g("name", "name_key")
WHERE d."status" = 'ACTIVE' AND LOWER(TRIM(d."name")) = 'marketing';

INSERT INTO "permissions" ("code", "name", "module") VALUES
  ('work_group.manage', 'Quản lý danh mục nhóm công việc', 'work_group'),
  ('work_group.assign', 'Gán nhóm công việc cho nhân viên', 'work_group')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "roles" AS r CROSS JOIN "permissions" AS p
WHERE (r."code" IN ('MANAGER', 'DIRECTOR') AND p."code" = 'work_group.manage')
   OR (r."code" = 'ADMIN' AND p."code" = 'work_group.assign')
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
