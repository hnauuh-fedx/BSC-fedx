import { parseArgs } from 'node:util';
import { Prisma, PrismaClient } from '@prisma/client';

type Scope = { cycleId: string; department: { id: string } | { name: string } };
type Apply = { actorId: string; reason: string };
const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

export async function backfillApprovedWorkGroups(prisma: PrismaClient, scope: Scope, apply?: Apply) {
  return prisma.$transaction(async db => {
    const cycle = await db.bsc_cycles.findUnique({
      where: { id: scope.cycleId }, select: { id: true, name: true, year: true, month: true, cycle_type: true },
    });
    if (!cycle || cycle.cycle_type !== 'MONTH') throw new Error('Không tìm thấy kỳ BSC tháng đã chọn.');

    const departments = await db.departments.findMany({
      where: 'id' in scope.department ? { id: scope.department.id } : { name: { equals: scope.department.name, mode: 'insensitive' } },
      select: { id: true, code: true, name: true }, take: 2,
    });
    if (departments.length !== 1) throw new Error('Cần xác định duy nhất một phòng ban. Có thể dùng --department-id.');
    const department = departments[0];

    const missing: Prisma.employee_bscWhereInput = {
      cycle_id: cycle.id, department_id: department.id, evaluation_status: 'APPROVED',
      work_group_snapshot_id: null, work_group_snapshot_name: null,
    };
    const owner = { deleted_at: null, department_id: department.id, work_group: { archived_at: null, department_id: department.id } };
    const [missingCount, candidates] = await Promise.all([
      db.employee_bsc.count({ where: missing }),
      db.employee_bsc.findMany({
        where: { ...missing, users_employee_bsc_employee_idTousers: owner },
        select: {
          id: true, work_group_captured_at: true,
          users_employee_bsc_employee_idTousers: { select: { employee_code: true, work_group: { select: { id: true, name: true } } } },
        },
        orderBy: { id: 'asc' },
      }),
    ]);
    const report = {
      cycle, department, missingCount, stillUnclassified: missingCount - candidates.length,
      candidates: candidates.map(row => ({
        bscId: row.id,
        employeeCode: row.users_employee_bsc_employee_idTousers.employee_code,
        workGroupName: row.users_employee_bsc_employee_idTousers.work_group!.name,
      })),
    };
    if (!apply) return { mode: 'PREVIEW', updated: 0, ...report };

    const now = new Date();
    const actor = await db.users.findFirst({
      where: {
        id: apply.actorId, status: 'ACTIVE', deleted_at: null,
        user_roles_user_roles_user_idTousers: { some: {
          scope_type: 'GLOBAL', scope_id: null,
          OR: [{ expires_at: null }, { expires_at: { gt: now } }],
          roles: { code: 'ADMIN', status: 'ACTIVE', role_permissions: { some: { permissions: { code: 'work_group.manage' } } } },
        } },
      },
      select: { id: true },
    });
    if (!actor || !apply.reason.trim()) throw new Error('Cần Admin toàn hệ thống đang hoạt động và lý do cập nhật.');
    for (const row of candidates) {
      const group = row.users_employee_bsc_employee_idTousers.work_group!;
      const capturedAt = row.work_group_captured_at ?? now;
      const changed = await db.employee_bsc.updateMany({
        where: {
          ...missing, id: row.id, work_group_captured_at: row.work_group_captured_at,
          users_employee_bsc_employee_idTousers: { ...owner, work_group: { ...owner.work_group, id: group.id, name: group.name } },
        },
        data: {
          work_group_snapshot_id: group.id, work_group_snapshot_name: group.name, work_group_captured_at: capturedAt,
        },
      });
      if (changed.count !== 1) throw new Error('Hồ sơ hoặc phân loại vừa thay đổi. Chạy lại lệnh xem trước.');
      await db.audit_logs.create({
        data: {
          user_id: actor.id, module: 'bsc', entity_type: 'employee_bsc', entity_id: row.id,
          action: 'BSC_APPROVED_WORK_GROUP_BACKFILLED',
          old_data: { workGroupId: null, workGroupName: null, capturedAt: row.work_group_captured_at?.toISOString() ?? null },
          new_data: {
            actorRole: 'ADMIN', actorScope: 'GLOBAL',
            cycleId: cycle.id, departmentId: department.id, workGroupId: group.id,
            workGroupName: group.name, capturedAt: capturedAt.toISOString(), reason: apply.reason.trim(),
          },
        },
      });
    }
    return { mode: 'APPLY', updated: candidates.length, ...report };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 });
}

async function main() {
  const { values } = parseArgs({ options: {
    'cycle-id': { type: 'string' }, department: { type: 'string' }, 'department-id': { type: 'string' },
    'actor-id': { type: 'string' }, reason: { type: 'string' }, apply: { type: 'boolean' },
  } });
  const cycleId = values['cycle-id'];
  const departmentName = values.department?.trim();
  const departmentId = values['department-id'];
  const actorId = values['actor-id'];
  const reason = values.reason?.trim();
  if (!cycleId || !UUID.test(cycleId) || Boolean(departmentName) === Boolean(departmentId)
    || (departmentId && !UUID.test(departmentId))) {
    throw new Error('Cần --cycle-id=<UUID> và một trong --department=<tên> hoặc --department-id=<UUID>.');
  }
  if (values.apply && (!actorId || !UUID.test(actorId) || !reason)) {
    throw new Error('--apply cần --actor-id=<UUID Admin> và --reason=<lý do>.');
  }
  const prisma = new PrismaClient();
  try {
    const result = await backfillApprovedWorkGroups(prisma, {
      cycleId, department: departmentId ? { id: departmentId } : { name: departmentName! },
    }, values.apply ? { actorId: actorId!, reason: reason! } : undefined);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch(error => {
    if (error instanceof Prisma.PrismaClientKnownRequestError || error instanceof Prisma.PrismaClientInitializationError) {
      console.error('Không thể hoàn tất cập nhật PostgreSQL. Kiểm tra kết nối, migration và chạy lại chế độ xem trước.');
    } else {
      console.error(error instanceof Error ? error.message : 'Không thể xử lý nhóm công việc.');
    }
    process.exitCode = 1;
  });
}
