DELETE FROM "role_permissions" AS rp
USING "roles" AS r, "permissions" AS p
WHERE rp."role_id" = r."id"
  AND rp."permission_id" = p."id"
  AND r."code" <> 'ADMIN'
  AND p."code" = 'work_group.manage';
