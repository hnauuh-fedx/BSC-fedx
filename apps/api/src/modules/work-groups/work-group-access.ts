import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/types/auth-user.type';

export const MANAGE_WORK_GROUPS = 'work_group.manage';
export const ASSIGN_WORK_GROUPS = 'work_group.assign';

export function assertWorkGroupManagement(actor: AuthUser) {
  if (!canManageWorkGroups(actor)) throw new ForbiddenException('Chỉ Admin toàn hệ thống được quản lý danh mục nhóm công việc.');
}

function canManageWorkGroups(actor: AuthUser) {
  return actor.roles.some(role => role.code === 'ADMIN' && role.scopeType === 'GLOBAL'
    && role.permissions?.includes(MANAGE_WORK_GROUPS));
}

export function workGroupDepartmentScope(actor: AuthUser, permission: string): Prisma.departmentsWhereInput {
  if (permission === MANAGE_WORK_GROUPS) {
    return canManageWorkGroups(actor) ? { status: 'ACTIVE' } : { id: { in: [] } };
  }
  const roles = actor.roles.filter(role => role.permissions?.includes(permission));
  if (roles.some(role => role.scopeType === 'GLOBAL')) return { status: 'ACTIVE' };
  return { id: { in: roles.flatMap(role => role.scopeType === 'DEPARTMENT' && role.scopeId ? [role.scopeId] : []) } };
}

export async function validateWorkGroupAssignment(
  db: Prisma.TransactionClient, actor: AuthUser, departmentId: string, groupId: string | null,
) {
  const department = await db.departments.findFirst({
    where: { AND: [{ id: departmentId }, workGroupDepartmentScope(actor, ASSIGN_WORK_GROUPS)] },
    select: { id: true },
  });
  if (!department) throw new ForbiddenException('Bạn không có quyền gán nhóm công việc trong phòng ban này.');
  if (groupId === null) return null;

  // Serialize assignments with archival so an archived group cannot gain a member.
  const [group] = await db.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM work_groups
    WHERE id = ${groupId}::uuid AND department_id = ${departmentId}::uuid AND archived_at IS NULL
    FOR UPDATE
  `;
  if (!group) throw new BadRequestException('Nhóm công việc phải đang hoạt động và thuộc đúng phòng ban.');
  return group.id;
}
