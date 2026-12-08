import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IsString, IsUUID, Length } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission, RequirePermissions } from '../../common/decorators/require-permissions.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { AuthUser } from '../../common/types/auth-user.type';
import { PrismaService } from '../../database/prisma.service';
import { JwtAccessGuard } from '../auth/guards/jwt-access.guard';
import { ASSIGN_WORK_GROUPS, MANAGE_WORK_GROUPS, workGroupDepartmentScope } from './work-group-access';

class WorkGroupQuery {
  @IsUUID() departmentId!: string;
}

class WorkGroupName {
  @IsString() @Length(1, 100) name!: string;
}

class CreateWorkGroup extends WorkGroupName {
  @IsUUID() departmentId!: string;
}

@Controller('work-groups')
@UseGuards(JwtAccessGuard, PermissionsGuard)
export class WorkGroupsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('departments') @RequirePermissions(MANAGE_WORK_GROUPS)
  departments(@CurrentUser() actor: AuthUser) {
    return this.prisma.departments.findMany({
      where: { AND: [{ status: 'ACTIVE' }, workGroupDepartmentScope(actor, MANAGE_WORK_GROUPS)] },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  @Get() @RequireAnyPermission(MANAGE_WORK_GROUPS, ASSIGN_WORK_GROUPS)
  list(@CurrentUser() actor: AuthUser, @Query() query: WorkGroupQuery) {
    return this.prisma.work_groups.findMany({
      where: {
        department_id: query.departmentId, archived_at: null,
        department: { status: 'ACTIVE', OR: [workGroupDepartmentScope(actor, MANAGE_WORK_GROUPS), workGroupDepartmentScope(actor, ASSIGN_WORK_GROUPS)] },
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  @Post() @RequirePermissions(MANAGE_WORK_GROUPS)
  create(@CurrentUser() actor: AuthUser, @Body() body: CreateWorkGroup) {
    return this.mutate(actor, body.departmentId, null, body.name);
  }

  @Patch(':id') @RequirePermissions(MANAGE_WORK_GROUPS)
  update(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() body: WorkGroupName) {
    return this.mutate(actor, null, id, body.name);
  }

  @Post(':id/archive') @HttpCode(200) @RequirePermissions(MANAGE_WORK_GROUPS)
  archive(@CurrentUser() actor: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.mutate(actor, null, id, null);
  }

  private async mutate(actor: AuthUser, departmentId: string | null, id: string | null, input: string | null) {
    const scope = { AND: [{ status: 'ACTIVE' }, workGroupDepartmentScope(actor, MANAGE_WORK_GROUPS)] };
    const name = input?.normalize('NFC').trim().replace(/\s+/g, ' ');
    if (input !== null && !name) throw new BadRequestException('Tên nhóm công việc là bắt buộc.');
    const nameData = { name: name ?? '', name_key: name?.toLocaleLowerCase('vi') ?? '' };
    try {
      return await this.prisma.$transaction(async db => {
        let before = id ? await db.work_groups.findFirst({ where: { id, archived_at: null, department: scope } }) : null;
        const targetDepartment = before?.department_id ?? departmentId;
        if (!targetDepartment || !await db.departments.findFirst({ where: { id: targetDepartment, ...scope }, select: { id: true } })) {
          throw new NotFoundException('Không tìm thấy nhóm công việc hoặc phòng ban trong phạm vi được quản lý.');
        }
        if (before) {
          const [locked] = await db.$queryRaw<Array<NonNullable<typeof before>>>`
            SELECT id, department_id, name, name_key, archived_at FROM work_groups WHERE id = ${before.id}::uuid AND archived_at IS NULL FOR UPDATE
          `;
          if (!locked) throw new ConflictException('Nhóm công việc vừa được xóa.');
          before = locked;
        }
        let after;
        if (!before) {
          after = await db.work_groups.create({ data: { department_id: targetDepartment, ...nameData } });
        } else if (input === null) {
          if (await db.users.count({ where: { work_group_id: before.id, deleted_at: null } })) {
            throw new ConflictException('Hãy chuyển nhân viên sang nhóm khác trước khi xóa nhóm này.');
          }
          after = await db.work_groups.update({ where: { id: before.id }, data: { archived_at: new Date() } });
        } else {
          after = await db.work_groups.update({ where: { id: before.id }, data: nameData });
        }
        await db.audit_logs.create({
          data: {
            user_id: actor.id, module: 'organization', entity_type: 'work_group', entity_id: after.id,
            action: !before ? 'WORK_GROUP_CREATED' : input === null ? 'WORK_GROUP_ARCHIVED' : 'WORK_GROUP_UPDATED',
            old_data: before ? { departmentId: before.department_id, name: before.name } : Prisma.JsonNull,
            new_data: { departmentId: after.department_id, name: after.name, archived: after.archived_at !== null },
          },
        });
        return { id: after.id, name: after.name };
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictException('Phòng ban đã có nhóm công việc cùng tên.');
      }
      throw error;
    }
  }
}
