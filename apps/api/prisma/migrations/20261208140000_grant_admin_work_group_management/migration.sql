INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" AS r CROSS JOIN "permissions" AS p
WHERE r."code" = 'ADMIN' AND p."code" = 'work_group.manage'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
