import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import ExcelJS from 'exceljs';
import { AuthUser } from '../../common/types/auth-user.type';
import { PrismaService } from '../../database/prisma.service';
import { AuditRequestMetadata } from '../employee-bsc/employee-bsc.types';
import { BSC_CLASSIFICATIONS } from '../employee-bsc/services/bsc-classification.service';
import { BscScoringService } from '../employee-bsc/services/bsc-scoring.service';
import { DIRECTOR_REVIEW_PERMISSIONS, hasGlobalDirectorPermission } from '../bsc-reviewers/bsc-reviewer-resolver';
import {
  BSC_REPORT_EXPORT_LIMIT,
  BSC_REPORT_GRADE_OPTIONS,
  BSC_REPORT_PERMISSIONS,
  BSC_REPORT_VIEW_PERMISSIONS,
  LEGACY_BSC_REPORT_GRADE,
} from './reports.constants';
import { BscDashboardQueryDto, BscReportFilterDto, BscReportQueryDto } from './reports.dto';
import { buildBscDetailWorkbook } from './bsc-detail-workbook';
import { assertReportPeriod, calendarCycleWhere, reportMonthRange, reportPeriodLabel } from './report-period';

const PLAN_STATUSES = ['DRAFT', 'SUBMITTED', 'RETURNED', 'APPROVED', 'REOPENED'] as const;
const EVALUATION_STATUSES = ['NOT_STARTED', 'DRAFT', 'SUBMITTED', 'RETURNED', 'APPROVED', 'REOPENED'] as const;
const WORKFLOW_STATUS_LABELS: Record<string, string> = {
  NOT_STARTED: 'Chưa bắt đầu', DRAFT: 'Nháp', SUBMITTED: 'Đã nộp / Chờ duyệt',
  RETURNED: 'Trả lại chỉnh sửa', APPROVED: 'Đã duyệt', REOPENED: 'Được mở lại',
};

const cycleSelect = { id: true, code: true, name: true, year: true, month: true, status: true } as const;

const reportSelect = {
  id: true, bsc_code: true, employee_id: true, department_id: true, cycle_id: true,
  plan_status: true, evaluation_status: true, employee_total_score: true, manager_total_score: true, final_score: true, final_grade: true,
  plan_approved_at: true, evaluation_approved_at: true, evaluation_approved_by: true, created_at: true, updated_at: true,
  work_group_snapshot_id: true, work_group_snapshot_name: true, work_group_captured_at: true,
  users_employee_bsc_employee_idTousers: { select: { employee_code: true, full_name: true,
    work_group: { select: { id: true, name: true, department_id: true, archived_at: true } },
  } },
  users_employee_bsc_direct_manager_idTousers: { select: { full_name: true } },
  departments: { select: { id: true, name: true } },
  positions: { select: { name: true } },
  bsc_cycles: { select: { id: true, code: true, name: true, year: true, month: true } },
} as const;

type ReportRecord = Prisma.employee_bscGetPayload<{ select: typeof reportSelect }>;
type AssignedScope = { self: boolean; global: boolean; departmentIds: string[] };
type ReportAccess = { personal: boolean; management: boolean; global: boolean; departmentIds: string[]; exportScope: AssignedScope | null };

function officialResult(record: Pick<ReportRecord, 'evaluation_status' | 'final_score' | 'final_grade'>) {
  const approved = record.evaluation_status === 'APPROVED';
  return {
    officialScore: approved ? record.final_score?.toString() ?? null : null,
    officialGrade: approved ? record.final_grade : null,
  };
}

@Injectable()
export class BscReportsService {
  constructor(private readonly prisma: PrismaService, private readonly scoring: BscScoringService) {}

  async findAll(actor: AuthUser, query: BscReportQueryDto) {
    const access = await this.reportAccess(actor);
    const where = await this.where(actor, query, access);
    const [records, total] = await this.prisma.$transaction([
      this.prisma.employee_bsc.findMany({ where, select: reportSelect, orderBy: { [query.sortBy]: query.sortOrder }, skip: (query.page - 1) * query.limit, take: query.limit }),
      this.prisma.employee_bsc.count({ where }),
    ]);
    return { items: await this.rows(records), page: query.page, limit: query.limit, total };
  }

  async summary(actor: AuthUser, query: BscReportFilterDto) {
    const access = await this.reportAccess(actor);
    return this.summaryWithAccess(actor, query, access);
  }

  async employeeResults(actor: AuthUser, query: BscReportFilterDto) {
    if (query.viewScope === 'PERSONAL') {
      throw new ForbiddenException({ code: 'AUTH_SCOPE_DENIED', message: 'Biểu đồ theo nhân viên áp dụng cho báo cáo đơn vị.' });
    }
    const access = await this.reportAccess(actor);
    const where = await this.where(actor, { ...query, viewScope: 'MANAGEMENT' }, access);
    const records = await this.prisma.employee_bsc.findMany({
      where,
      select: {
        id: true, employee_id: true, cycle_id: true, evaluation_status: true, final_score: true, final_grade: true,
        users_employee_bsc_employee_idTousers: { select: { employee_code: true, full_name: true } },
        bsc_cycles: { select: { code: true, name: true, year: true, month: true, start_date: true } },
      },
      orderBy: [{ bsc_cycles: { year: 'desc' } }, { bsc_cycles: { month: 'desc' } }, { id: 'asc' }],
    });
    return records.map(record => ({
      id: record.id,
      employeeId: record.employee_id,
      employeeName: record.users_employee_bsc_employee_idTousers.full_name,
      employeeCode: record.users_employee_bsc_employee_idTousers.employee_code,
      cycleId: record.cycle_id,
      cycleCode: record.bsc_cycles.code,
      cycleName: record.bsc_cycles.name,
      cycleYear: record.bsc_cycles.year,
      cycleMonth: record.bsc_cycles.month,
      cycleStartDate: record.bsc_cycles.start_date.toISOString(),
      ...officialResult(record),
    }));
  }

  private async summaryWithAccess(actor: AuthUser, query: BscReportFilterDto, access: ReportAccess) {
    const where = await this.where(actor, query, access);
    const scoreTrendQuery = query.year
      ? this.monthlyScoreTrend(where, query)
      : this.where(actor, { ...query, cycleId: undefined }, access).then(trendWhere => this.scoreTrend(trendWhere));
    const approvedWhere: Prisma.employee_bscWhereInput = { AND: [where, { evaluation_status: 'APPROVED', final_score: { not: null }, final_grade: { not: null } }] };
    const sharedPlanQueue = hasGlobalDirectorPermission(actor, DIRECTOR_REVIEW_PERMISSIONS.PLAN);
    const sharedEvaluationQueue = hasGlobalDirectorPermission(actor, DIRECTOR_REVIEW_PERMISSIONS.EVALUATION);
    const sharedReopenQueue = hasGlobalDirectorPermission(actor, DIRECTOR_REVIEW_PERMISSIONS.REOPEN);
    const assignedBscWhere: Prisma.employee_bscWhereInput = { AND: [where, this.activeManagerWhere(actor.id)] };
    const [totalBsc, employees, planGroups, evaluationGroups, gradeGroups, average, pendingPlanReviews, pendingEvaluationReviews, pendingReopenRequests, departmentProgress, scoreTrend] = await Promise.all([
      this.prisma.employee_bsc.count({ where }),
      this.prisma.employee_bsc.groupBy({ by: ['employee_id'], where }),
      this.prisma.employee_bsc.groupBy({ by: ['plan_status'], where, _count: { _all: true } }),
      this.prisma.employee_bsc.groupBy({ by: ['evaluation_status'], where, _count: { _all: true } }),
      this.prisma.employee_bsc.groupBy({ by: ['final_grade'], where: approvedWhere, _count: { _all: true } }),
      this.prisma.employee_bsc.aggregate({ where: approvedWhere, _avg: { final_score: true } }),
      this.prisma.bsc_approval_steps.count({ where: { ...(sharedPlanQueue ? {} : { approver_id: actor.id }), stage: 'PLAN', status: 'PENDING', employee_bsc: { is: sharedPlanQueue ? where : assignedBscWhere } } }),
      this.prisma.bsc_approval_steps.count({ where: { ...(sharedEvaluationQueue ? {} : { approver_id: actor.id }), stage: 'EVALUATION', status: 'PENDING', employee_bsc: { is: sharedEvaluationQueue ? where : assignedBscWhere } } }),
      this.prisma.bsc_unlock_requests.count({ where: { status: 'PENDING', ...(sharedReopenQueue ? {} : { reviewer_id: actor.id }), employee_bsc: sharedReopenQueue ? where : assignedBscWhere } }),
      this.departmentProgress(where),
      scoreTrendQuery,
    ]);
    const gradeDistribution = this.countMap(BSC_CLASSIFICATIONS, gradeGroups.map(row => [row.final_grade ?? '', row._count._all]));
    const legacyGradeCount = gradeGroups.find(row => row.final_grade === LEGACY_BSC_REPORT_GRADE)?._count._all ?? 0;
    if (legacyGradeCount > 0) gradeDistribution[LEGACY_BSC_REPORT_GRADE] = legacyGradeCount;
    return {
      totalBsc,
      employeeCount: employees.length,
      planStatusCounts: this.countMap(PLAN_STATUSES, planGroups.map(row => [row.plan_status, row._count._all])),
      evaluationStatusCounts: this.countMap(EVALUATION_STATUSES, evaluationGroups.map(row => [row.evaluation_status, row._count._all])),
      pendingPlanReviews,
      pendingEvaluationReviews,
      pendingReopenRequests,
      gradeDistribution,
      approvedAverageScore: average._avg.final_score?.toString() ?? null,
      departmentProgress,
      scoreTrend,
    };
  }

  async dashboard(actor: AuthUser, query: BscDashboardQueryDto) {
    const access = await this.reportAccess(actor);
    assertReportPeriod(query);
    const cycle = query.cycleId
      ? await this.prisma.bsc_cycles.findUnique({ where: { id: query.cycleId }, select: cycleSelect })
      : query.year ? null : await this.currentCycle();
    if (query.cycleId && !cycle) {
      throw new BadRequestException({ code: 'BSC_CYCLE_NOT_FOUND', message: 'Không tìm thấy kỳ BSC đã chọn.' });
    }
    if (access.personal && !access.management) {
      if (query.year) throw new ForbiddenException({ code: 'AUTH_SCOPE_DENIED', message: 'Tổng quan nhiều kỳ chỉ áp dụng cho báo cáo quản lý.' });
      const active = this.activeOrganizationWhere();
      const [recentRecords, currentRecord] = await Promise.all([
        this.prisma.employee_bsc.findMany({ where: { AND: [{ employee_id: actor.id }, active] }, select: reportSelect, orderBy: { created_at: 'desc' }, take: 6 }),
        cycle ? this.prisma.employee_bsc.findFirst({ where: { AND: [{ employee_id: actor.id, cycle_id: cycle.id }, active] }, select: reportSelect }) : Promise.resolve(null),
      ]);
      const records = currentRecord && !recentRecords.some(record => record.id === currentRecord.id) ? [currentRecord, ...recentRecords] : recentRecords;
      const rows = await this.rows(records);
      const currentBsc = cycle ? rows.find(row => row.cycleId === cycle.id) ?? null : null;
      const actions = currentBsc ? this.ownerActions(currentBsc) : cycle ? [{ code: 'CREATE_BSC', label: 'Tạo BSC cho kỳ hiện tại', href: `/employee-bsc/new?cycleId=${cycle.id}` }] : [];
      return { kind: 'EMPLOYEE', currentCycle: cycle, currentBsc, actions, recentBsc: rows.slice(0, 6) };
    }
    if (!access.management) throw new ForbiddenException({ code: 'AUTH_PERMISSION_DENIED', message: 'Bạn không có quyền xem dashboard BSC.' });
    const filter = Object.assign(new BscReportFilterDto(), query, {
      viewScope: 'MANAGEMENT' as const,
      cycleId: cycle?.id,
    });
    const summary = await this.summaryWithAccess(actor, filter, access);
    return {
      kind: 'MANAGEMENT',
      currentCycle: cycle,
      notCreated: query.year ? null : cycle ? await this.notCreated(cycle.id, access, query) : 0,
      grades: BSC_REPORT_GRADE_OPTIONS,
      ...summary,
    };
  }

  private async currentCycle() {
    return await this.prisma.bsc_cycles.findFirst({
      where: { status: 'OPEN', start_date: { lte: new Date() } },
      orderBy: { start_date: 'desc' }, select: cycleSelect,
    }) ?? await this.prisma.bsc_cycles.findFirst({
      where: { status: 'OPEN' },
      orderBy: [{ start_date: 'desc' }, { created_at: 'desc' }], select: cycleSelect,
    });
  }

  async options(actor: AuthUser, query: BscReportFilterDto = new BscReportFilterDto()) {
    assertReportPeriod(query);
    const access = await this.reportAccess(actor);
    const scope = this.scopeWhere(actor, access, query.viewScope);
    const canExportPersonal = access.personal && access.exportScope !== null && (
      access.exportScope.self
      || access.exportScope.global
      || access.exportScope.departmentIds.includes(actor.departmentId)
    );
    const canExportManagement = access.management && access.exportScope !== null && (
      access.exportScope.global
      || (access.global && access.exportScope.departmentIds.length > 0)
      || access.exportScope.departmentIds.some(id => access.departmentIds.includes(id))
    );
    const capabilities = {
      canViewPersonal: access.personal,
      canViewManagement: access.management,
      canExportPersonal,
      canExportManagement,
      defaultScope: access.management ? 'MANAGEMENT' as const : 'PERSONAL' as const,
    };
    if (query.viewScope === 'MANAGEMENT') {
      const departmentScope: Prisma.departmentsWhereInput = access.global
        ? { status: 'ACTIVE' }
        : { id: { in: access.departmentIds }, status: 'ACTIVE' };
      const employeeScope = await this.managementEmployeeOptionsWhere(actor, query, access);
      const [cycles, departments, employees, workGroups, currentCycle] = await Promise.all([
        this.prisma.bsc_cycles.findMany({ orderBy: [{ year: 'desc' }, { month: 'desc' }], select: { id: true, code: true, name: true, year: true, month: true, status: true } }),
        this.prisma.departments.findMany({ where: departmentScope, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
        this.prisma.users.findMany({ where: employeeScope, orderBy: { full_name: 'asc' }, select: { id: true, employee_code: true, full_name: true, department_id: true } }),
        this.prisma.work_groups.findMany({
          where: { department: departmentScope },
          select: { id: true, name: true, department_id: true, archived_at: true },
          orderBy: { name: 'asc' },
        }),
        this.currentCycle(),
      ]);
      return { capabilities, grades: BSC_REPORT_GRADE_OPTIONS, cycles, departments, employees, workGroups, currentCycleId: currentCycle?.id ?? null };
    }
    const bscs = await this.prisma.employee_bsc.findMany({ where: { AND: [scope, this.activeOrganizationWhere()] }, distinct: ['employee_id'], select: { employee_id: true, department_id: true } });
    const employeeIds = bscs.map(row => row.employee_id);
    const departmentIds = [...new Set(bscs.map(row => row.department_id))];
    const [cycles, departments, employees] = await Promise.all([
      this.prisma.bsc_cycles.findMany({ orderBy: [{ year: 'desc' }, { month: 'desc' }], select: { id: true, code: true, name: true, year: true, month: true, status: true } }),
      this.prisma.departments.findMany({ where: { id: { in: departmentIds } }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
      this.prisma.users.findMany({ where: { id: { in: employeeIds } }, orderBy: { full_name: 'asc' }, select: { id: true, employee_code: true, full_name: true, department_id: true } }),
    ]);
    return {
      capabilities,
      grades: BSC_REPORT_GRADE_OPTIONS,
      cycles,
      departments,
      employees,
    };
  }

  async export(actor: AuthUser, query: BscReportQueryDto, metadata: AuditRequestMetadata = {}) {
    const access = await this.reportAccess(actor);
    if (!access.exportScope) throw new ForbiddenException({ code: 'AUTH_PERMISSION_DENIED', message: 'Bạn không có quyền xuất báo cáo BSC.' });
    if (query.employeeId && access.exportScope.self && !access.exportScope.global
      && access.exportScope.departmentIds.length === 0 && query.employeeId !== actor.id) {
      throw new ForbiddenException({ code: 'AUTH_SCOPE_DENIED', message: 'Bạn chỉ được xuất BSC cá nhân của chính mình.' });
    }
    if (query.departmentId) this.assertAssignedDepartmentAccess(actor, query.departmentId, access.exportScope);
    const viewWhere = await this.where(actor, query, access);
    const where: Prisma.employee_bscWhereInput = { AND: [viewWhere, this.assignedScopeWhere(actor, access.exportScope)] };
    const [total, cycle] = await Promise.all([
      this.prisma.employee_bsc.count({ where }),
      query.cycleId ? this.prisma.bsc_cycles.findUnique({ where: { id: query.cycleId }, select: { name: true } }) : Promise.resolve(null),
    ]);
    if (total > BSC_REPORT_EXPORT_LIMIT) throw new BadRequestException({ code: 'BSC_REPORT_EXPORT_TOO_LARGE', message: `Báo cáo vượt giới hạn ${BSC_REPORT_EXPORT_LIMIT} dòng. Hãy thu hẹp bộ lọc.` });
    const records = await this.prisma.employee_bsc.findMany({ where, select: reportSelect, orderBy: { [query.sortBy]: query.sortOrder }, take: BSC_REPORT_EXPORT_LIMIT });
    if (query.employeeId && query.cycleId && records.length === 1) {
      const record = records[0];
      const items = await this.prisma.employee_bsc_items.findMany({ where: { employee_bsc_id: record.id }, orderBy: [{ goal_group_code: 'asc' }, { sort_order: 'asc' }] });
      const score = this.scoring.scoreBsc(items.map(item => ({ itemId: item.id, calculationMethod: item.calculation_method,
        targetValue: item.target_value, actualValue: item.actual_value, weight: item.weight })));
      const scoreByItem = new Map(score.items.map(item => [item.itemId, item]));
      const evaluationApprover = record.evaluation_approved_by
        ? await this.prisma.users.findUnique({ where: { id: record.evaluation_approved_by }, select: { full_name: true } }) : null;
      const buffer = await buildBscDetailWorkbook({ sheetName: 'BSC cá nhân', subjectLabel: 'HỌ VÀ TÊN',
        subjectName: record.users_employee_bsc_employee_idTousers.full_name, departmentName: record.departments.name,
        positionName: record.positions.name, workGroupName: this.workGroupName(record), cycleName: record.bsc_cycles.name, cycleYear: record.bsc_cycles.year,
        evaluatorName: evaluationApprover?.full_name ?? '',
        implementerName: record.users_employee_bsc_employee_idTousers.full_name,
        totalScore: score.isComplete ? Number(record.final_score ?? score.totalWeightedScore) : null, finalGrade: record.final_grade,
        items: items.map(item => { const itemScore = scoreByItem.get(item.id); return { kpo: item.description, kpi: item.kpi_name, goalGroupCode: item.goal_group_code,
          unit: item.measurement_unit, target: item.target_value === null ? item.target_text : Number(item.target_value), weight: Number(item.weight), frequency: item.measurement_frequency,
          actual: item.actual_value === null ? item.actual_text : Number(item.actual_value), achievement: itemScore?.roundedAchievementPercentage ?? null,
          workScore: itemScore?.roundedWorkScore ?? null, weightedScore: itemScore?.weightedScore ?? null,
          explanation: item.employee_note ?? item.manager_note, sortOrder: item.sort_order }; }) });
      await this.prisma.audit_logs.create({ data: { user_id: actor.id, module: 'bsc', entity_type: 'employee_bsc', entity_id: record.id,
        action: 'BSC_EXPORTED', ip_address: metadata.ipAddress, user_agent: metadata.userAgent,
        new_data: { filters: this.safeFilters(query), format: 'xlsx', itemCount: items.length, exportedAt: new Date().toISOString() } } });
      return { buffer, fileName: `employee-bsc-${record.bsc_code}.xlsx` };
    }
    const rows = await this.rows(records);
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'BSC Management'; workbook.created = new Date();
    const sheet = workbook.addWorksheet('BSC Report', { views: [{ state: 'frozen', ySplit: 5 }] });
    sheet.mergeCells('A1:O1'); sheet.getCell('A1').value = 'BÁO CÁO TỔNG HỢP BSC'; sheet.getCell('A1').font = { bold: true, size: 16 };
    const headerScope = [
      reportPeriodLabel(query, cycle?.name),
      query.departmentId ? rows[0]?.departmentName ?? 'Phòng ban đã chọn' : null,
      query.workGroupId ? [...new Set(rows.map(row => row.workGroupName))].join(' / ') || 'Nhóm đã chọn' : null,
      query.employeeId ? rows[0]?.employeeName ?? 'Nhân viên đã chọn' : null,
    ].filter(Boolean).join(' · ');
    sheet.mergeCells('A2:O2'); sheet.getCell('A2').value = 'Phạm vi: ' + headerScope;
    sheet.mergeCells('A3:O3'); sheet.getCell('A3').value = `Thời gian xuất: ${new Date().toISOString()}`;
    const headers = ['Mã nhân viên', 'Họ tên', 'Phòng ban', 'Chức danh', 'Quản lý trực tiếp', 'Kỳ BSC', 'Trạng thái kế hoạch', 'Trạng thái đánh giá', 'Tổng tỷ trọng', 'Số KPI', 'Final score', 'Final grade', 'Ngày duyệt kế hoạch', 'Ngày duyệt đánh giá', 'Nhóm công việc'];
    const header = sheet.addRow([]); const headerRow = sheet.addRow(headers); void header;
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } }; headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
    for (const row of rows) sheet.addRow([row.employeeCode, row.employeeName, row.departmentName, row.positionName, row.directManagerName, row.cycleName, this.statusLabel(row.planStatus), this.statusLabel(row.evaluationStatus), Number(row.totalWeight), row.kpiCount, row.officialScore === null ? null : Number(row.officialScore), row.officialGrade, row.planApprovedAt, row.evaluationApprovedAt, row.workGroupName]);
    sheet.columns = [14, 24, 22, 20, 24, 20, 18, 22, 15, 10, 14, 12, 20, 24, 22].map(width => ({ width }));
    sheet.autoFilter = { from: 'A5', to: 'O5' };
    const bytes = await workbook.xlsx.writeBuffer();
    await this.prisma.audit_logs.create({ data: { user_id: actor.id, module: 'bsc', entity_type: 'bsc_report', action: 'BSC_REPORT_EXPORTED',
      ip_address: metadata.ipAddress, user_agent: metadata.userAgent,
      new_data: { filters: this.safeFilters(query), format: 'xlsx', rowCount: rows.length, exportedAt: new Date().toISOString() } } });
    const periodFileSuffix = query.month ? 'thang-' + query.month + '-' + query.year
      : query.quarter ? 'quy-' + query.quarter + '-' + query.year
      : query.year ? 'nam-' + query.year : new Date().toISOString().slice(0, 10);
    return { buffer: Buffer.from(bytes), fileName: 'bsc-report-' + periodFileSuffix + '.xlsx' };
  }

  private async where(actor: AuthUser, query: BscReportFilterDto, access: ReportAccess): Promise<Prisma.employee_bscWhereInput> {
    assertReportPeriod(query);
    if (query.departmentId) await this.assertDepartmentAccess(actor, query.departmentId, access);
    const filters: Prisma.employee_bscWhereInput[] = [this.scopeWhere(actor, access, query.viewScope), this.activeOrganizationWhere()];
    if (query.cycleId) filters.push({ cycle_id: query.cycleId });
    if (query.year) filters.push({ bsc_cycles: calendarCycleWhere(query) });
    if (query.departmentId) filters.push({ department_id: query.departmentId });
    if (query.employeeId) filters.push({ employee_id: query.employeeId });
    if (query.workGroupId) {
      const group = await this.prisma.work_groups.findUnique({
        where: { id: query.workGroupId }, select: { department_id: true, archived_at: true },
      });
      if (!group) return { id: { in: [] } };
      const snapshot = { work_group_snapshot_id: query.workGroupId };
      filters.push(group.archived_at ? snapshot : { OR: [
        snapshot,
        { department_id: group.department_id, work_group_captured_at: null, evaluation_status: { not: 'APPROVED' },
          users_employee_bsc_employee_idTousers: { work_group: { id: query.workGroupId, archived_at: null } } },
      ] });
    }
    if (query.planStatus) filters.push({ plan_status: query.planStatus });
    if (query.evaluationStatus) filters.push({ evaluation_status: query.evaluationStatus });
    if (query.finalGrade) filters.push({ evaluation_status: 'APPROVED', final_grade: query.finalGrade });
    if (query.search?.trim()) filters.push({ users_employee_bsc_employee_idTousers: { OR: [{ employee_code: { contains: query.search.trim(), mode: 'insensitive' } }, { full_name: { contains: query.search.trim(), mode: 'insensitive' } }] } });
    return { AND: filters };
  }

  private async managementEmployeeOptionsWhere(actor: AuthUser, query: BscReportFilterDto, access: ReportAccess): Promise<Prisma.usersWhereInput> {
    const department = query.departmentId ? { department_id: query.departmentId } : {};
    if (!query.workGroupId && !query.cycleId && !query.year && !query.departmentId) {
      return this.eligibleManagementUsersWhere(access);
    }
    const { cycleId, year, quarter, month, departmentId, workGroupId } = query;
    const where = await this.where(actor, {
      viewScope: 'MANAGEMENT', cycleId, year, quarter, month, departmentId, workGroupId,
    }, access);
    const matchingEmployees = { employee_bsc_employee_bsc_employee_idTousers: { some: where } };
    if (year) return matchingEmployees;
    const currentMembers = this.eligibleManagementUsersWhere(access, [
      department,
      ...(workGroupId ? [{ work_group: { id: workGroupId, archived_at: null } }] : []),
      ...(cycleId ? [{ employee_bsc_employee_bsc_employee_idTousers: { none: { cycle_id: cycleId } } }] : []),
    ]);
    return { OR: [matchingEmployees, currentMembers] };
  }

  private workGroupName(record: ReportRecord): string {
    const current = record.users_employee_bsc_employee_idTousers.work_group;
    const name = record.work_group_captured_at || record.evaluation_status === 'APPROVED'
      ? record.work_group_snapshot_name
      : current?.department_id === record.department_id && !current.archived_at ? current.name : null;
    return name ?? 'Chưa phân loại';
  }

  private scopeWhere(
    actor: AuthUser,
    access: ReportAccess,
    requestedScope?: 'PERSONAL' | 'MANAGEMENT',
  ): Prisma.employee_bscWhereInput {
    if (requestedScope === 'PERSONAL') {
      if (!access.personal) {
        throw new ForbiddenException({ code: 'AUTH_SCOPE_DENIED', message: 'Bạn không có quyền xem báo cáo cá nhân.' });
      }
      return { employee_id: actor.id };
    }
    if (requestedScope === 'MANAGEMENT') {
      if (!access.management) {
        throw new ForbiddenException({ code: 'AUTH_SCOPE_DENIED', message: 'Bạn không có quyền xem báo cáo đơn vị.' });
      }
      if (access.global) return {};
      if (access.departmentIds.length) return { department_id: { in: access.departmentIds } };
      throw new ForbiddenException({ code: 'AUTH_SCOPE_DENIED', message: 'Bạn chưa được gán phạm vi đơn vị để xem báo cáo.' });
    }
    const clauses: Prisma.employee_bscWhereInput[] = [];
    if (access.personal) clauses.push({ employee_id: actor.id });
    if (access.management) {
      if (access.global) return {};
      if (access.departmentIds.length) clauses.push({ department_id: { in: access.departmentIds } });
    }
    if (!clauses.length) throw new ForbiddenException({ code: 'AUTH_PERMISSION_DENIED', message: 'Bạn không có quyền xem báo cáo BSC.' });
    return clauses.length === 1 ? clauses[0] : { OR: clauses };
  }

  private activeOrganizationWhere(): Prisma.employee_bscWhereInput {
    return {
      users_employee_bsc_employee_idTousers: { status: 'ACTIVE', deleted_at: null },
      departments: { status: 'ACTIVE' },
      positions: { status: 'ACTIVE' },
    };
  }

  private activeManagerWhere(managerId: string): Prisma.employee_bscWhereInput {
    const now = new Date();
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    return { users_employee_bsc_employee_idTousers: {
      direct_manager_id: managerId,
      manager_relationships_manager_relationships_employee_idTousers: { some: {
        manager_id: managerId, is_primary: true, start_date: { lte: date }, OR: [{ end_date: null }, { end_date: { gte: date } }],
        users_manager_relationships_manager_idTousers: { status: 'ACTIVE', deleted_at: null, departments: { status: 'ACTIVE' }, positions: { status: 'ACTIVE' } },
      } },
    } };
  }

  private async rows(records: ReportRecord[]) {
    const ids = records.map(record => record.id);
    const aggregates = ids.length ? await this.prisma.employee_bsc_items.groupBy({ by: ['employee_bsc_id'], where: { employee_bsc_id: { in: ids } }, _count: { _all: true }, _sum: { weight: true } }) : [];
    const byBsc = new Map(aggregates.map(row => [row.employee_bsc_id, row]));
    return records.map(record => {
      const item = byBsc.get(record.id);
      return {
        id: record.id, bscCode: record.bsc_code, employeeId: record.employee_id,
        employeeCode: record.users_employee_bsc_employee_idTousers.employee_code,
        employeeName: record.users_employee_bsc_employee_idTousers.full_name,
        departmentId: record.department_id, departmentName: record.departments.name,
        workGroupName: this.workGroupName(record),
        positionName: record.positions.name, directManagerName: record.users_employee_bsc_direct_manager_idTousers?.full_name ?? '',
        cycleId: record.cycle_id, cycleCode: record.bsc_cycles.code, cycleName: record.bsc_cycles.name,
        planStatus: record.plan_status, evaluationStatus: record.evaluation_status,
        totalWeight: item?._sum.weight?.toString() ?? '0', kpiCount: item?._count._all ?? 0,
        ...officialResult(record),
        planApprovedAt: record.plan_approved_at, evaluationApprovedAt: record.evaluation_approved_at,
      };
    });
  }

  private async departmentProgress(where: Prisma.employee_bscWhereInput) {
    const [totals, approved] = await Promise.all([
      this.prisma.employee_bsc.groupBy({ by: ['department_id'], where, _count: { _all: true } }),
      this.prisma.employee_bsc.groupBy({ by: ['department_id'], where: { AND: [where, { evaluation_status: 'APPROVED' }] }, _count: { _all: true } }),
    ]);
    const names = await this.prisma.departments.findMany({ where: { id: { in: totals.map(row => row.department_id) } }, select: { id: true, name: true } });
    const nameById = new Map(names.map(row => [row.id, row.name])); const approvedById = new Map(approved.map(row => [row.department_id, row._count._all]));
    return totals.map(row => ({ departmentId: row.department_id, departmentName: nameById.get(row.department_id) ?? '', totalBsc: row._count._all, approvedBsc: approvedById.get(row.department_id) ?? 0, completionPercentage: row._count._all ? Math.round(((approvedById.get(row.department_id) ?? 0) / row._count._all) * 10_000) / 100 : 0 }));
  }

  private async scoreTrend(where: Prisma.employee_bscWhereInput) {
    const groups = await this.prisma.employee_bsc.groupBy({
      by: ['cycle_id'],
      where: { AND: [where, { evaluation_status: 'APPROVED', final_score: { not: null } }] },
      _avg: { final_score: true },
      _count: { _all: true },
    });
    if (!groups.length) return [];
    const cycles = await this.prisma.bsc_cycles.findMany({
      where: { id: { in: groups.map(row => row.cycle_id) } },
      select: { id: true, name: true, year: true, month: true },
    });
    const groupByCycle = new Map(groups.map(row => [row.cycle_id, row]));
    return cycles
      .map(cycle => {
        const group = groupByCycle.get(cycle.id);
        return {
          cycleId: cycle.id,
          cycleName: cycle.name,
          year: cycle.year,
          month: cycle.month,
          approvedAverageScore: group?._avg.final_score?.toString() ?? null,
          approvedCount: group?._count._all ?? 0,
        };
      })
      .sort((left, right) => left.year - right.year || (left.month ?? 0) - (right.month ?? 0) || left.cycleName.localeCompare(right.cycleName))
      .slice(-12);
  }

  private async monthlyScoreTrend(where: Prisma.employee_bscWhereInput, query: BscReportFilterDto) {
    const [cycles, approvals] = await Promise.all([
      this.prisma.bsc_cycles.findMany({
        where: calendarCycleWhere(query), select: { id: true, month: true },
      }),
      this.prisma.employee_bsc.groupBy({
        by: ['cycle_id', 'final_grade'],
        where: { AND: [where, { evaluation_status: 'APPROVED' }] },
        _sum: { final_score: true },
        _count: { _all: true, final_score: true },
      }),
    ]);
    const monthByCycle = new Map(cycles.map(cycle => [cycle.id, cycle.month]));
    const totalsByMonth = new Map<number, { score: Prisma.Decimal; scored: number; approved: number }>();
    for (const row of approvals) {
      const month = monthByCycle.get(row.cycle_id);
      if (!month) continue;
      const totals = totalsByMonth.get(month) ?? { score: new Prisma.Decimal(0), scored: 0, approved: 0 };
      if (row.final_grade !== null) {
        totals.score = totals.score.plus(row._sum.final_score ?? 0);
        totals.scored += row._count.final_score;
      }
      totals.approved += row._count._all;
      totalsByMonth.set(month, totals);
    }
    const [start, end] = reportMonthRange(query);
    return Array.from({ length: end - start + 1 }, (_, index) => {
      const month = start + index;
      const totals = totalsByMonth.get(month);
      return {
        cycleId: null,
        cycleName: 'Tháng ' + month,
        year: query.year!,
        month,
        approvedAverageScore: totals?.scored ? totals.score.div(totals.scored).toString() : null,
        approvedCount: totals?.approved ?? 0,
      };
    });
  }

  private async notCreated(cycleId: string, access: ReportAccess, query: BscReportFilterDto) {
    const filters: Prisma.usersWhereInput[] = [];
    if (query.workGroupId) filters.push({ work_group: { id: query.workGroupId, archived_at: null } });
    if (query.departmentId) filters.push({ department_id: query.departmentId });
    if (query.employeeId) filters.push({ id: query.employeeId });
    if (query.search?.trim()) {
      const search = query.search.trim();
      filters.push({ OR: [
        { employee_code: { contains: search, mode: 'insensitive' } },
        { full_name: { contains: search, mode: 'insensitive' } },
      ] });
    }
    const eligible = await this.prisma.users.findMany({
      where: this.eligibleManagementUsersWhere(access, filters),
      select: { id: true },
    });
    if (!eligible.length) return 0;
    const existing = await this.prisma.employee_bsc.findMany({ where: { cycle_id: cycleId, employee_id: { in: eligible.map(row => row.id) } }, select: { employee_id: true } });
    return eligible.length - new Set(existing.map(row => row.employee_id)).size;
  }

  private eligibleManagementUsersWhere(access: ReportAccess, filters: Prisma.usersWhereInput[] = []): Prisma.usersWhereInput {
    const scope: Prisma.usersWhereInput = access.global
      ? {}
      : { department_id: { in: access.departmentIds } };
    return { AND: [scope, ...filters, {
      status: 'ACTIVE', deleted_at: null, departments: { status: 'ACTIVE' }, positions: { status: 'ACTIVE' },
      user_roles_user_roles_user_idTousers: { some: {
        OR: [{ expires_at: null }, { expires_at: { gt: new Date() } }],
        roles: { status: 'ACTIVE', code: { in: ['EMPLOYEE', 'MANAGER'] } },
      } },
    }] };
  }

  private ownerActions(row: Awaited<ReturnType<BscReportsService['rows']>>[number]) {
    if (['DRAFT', 'RETURNED', 'REOPENED'].includes(row.planStatus)) return [{ code: 'COMPLETE_PLAN', label: 'Hoàn thiện và nộp kế hoạch', href: `/employee-bsc/${row.id}` }];
    if (row.planStatus === 'APPROVED' && ['DRAFT', 'RETURNED', 'REOPENED'].includes(row.evaluationStatus)) return [{ code: 'COMPLETE_EVALUATION', label: 'Hoàn thiện và nộp đánh giá', href: `/employee-bsc/${row.id}` }];
    return [];
  }

  private countMap(keys: readonly string[], entries: Array<[string, number]>) { const values = Object.fromEntries(keys.map(key => [key, 0])) as Record<string, number>; for (const [key, count] of entries) if (key in values) values[key] = count; return values; }
  private async reportAccess(actor: AuthUser): Promise<ReportAccess> {
    const assignments = await this.prisma.user_roles.findMany({
      where: { user_id: actor.id, OR: [{ expires_at: null }, { expires_at: { gt: new Date() } }], roles: { status: 'ACTIVE' } },
      select: { scope_type: true, scope_id: true, roles: { select: { role_permissions: { where: { permissions: { code: { in: [...BSC_REPORT_VIEW_PERMISSIONS, BSC_REPORT_PERMISSIONS.EXPORT] } } }, select: { permissions: { select: { code: true } } } } } } },
    });
    let personal = false; let management = false; let global = false;
    const departmentIds = new Set<string>(); const exportDepartmentIds = new Set<string>();
    let canExport = false; let exportGlobal = false; let exportSelf = false;
    for (const assignment of assignments) {
      const permissions = new Set(assignment.roles.role_permissions.map(item => item.permissions.code));
      if (permissions.has(BSC_REPORT_PERMISSIONS.PERSONAL)) personal = true;
      if (permissions.has(BSC_REPORT_PERMISSIONS.UNIT) || permissions.has(BSC_REPORT_PERMISSIONS.ORGANIZATION)) {
        if (assignment.scope_type === 'GLOBAL') { management = true; global = true; }
        if (assignment.scope_type === 'DEPARTMENT' && assignment.scope_id) { management = true; departmentIds.add(assignment.scope_id); }
      }
      if (permissions.has(BSC_REPORT_PERMISSIONS.EXPORT)) {
        canExport = true;
        if (assignment.scope_type === 'GLOBAL') exportGlobal = true;
        if (assignment.scope_type === 'DEPARTMENT' && assignment.scope_id) exportDepartmentIds.add(assignment.scope_id);
        if (assignment.scope_type === 'SELF') exportSelf = true;
      }
    }
    if (!personal && !management) throw new ForbiddenException({ code: 'AUTH_PERMISSION_DENIED', message: 'Bạn không có quyền xem báo cáo BSC.' });
    return { personal, management, global, departmentIds: [...departmentIds], exportScope: canExport ? { self: exportSelf, global: exportGlobal, departmentIds: [...exportDepartmentIds] } : null };
  }

  private assignedScopeWhere(actor: AuthUser, scope: AssignedScope): Prisma.employee_bscWhereInput {
    if (scope.global) return {};
    const clauses: Prisma.employee_bscWhereInput[] = [];
    if (scope.self) clauses.push({ employee_id: actor.id });
    if (scope.departmentIds.length) clauses.push({ department_id: { in: scope.departmentIds } });
    return clauses.length === 1 ? clauses[0] : { OR: clauses };
  }

  private assertAssignedDepartmentAccess(actor: AuthUser, departmentId: string, scope: AssignedScope) {
    if (scope.global || scope.departmentIds.includes(departmentId) || (scope.self && actor.departmentId === departmentId)) return;
    throw new ForbiddenException({ code: 'AUTH_SCOPE_DENIED', message: 'Bạn không có quyền xuất dữ liệu của đơn vị này.' });
  }

  private async assertDepartmentAccess(actor: AuthUser, departmentId: string, access: ReportAccess) {
    if (access.global || access.departmentIds.includes(departmentId)) return;
    if (!(access.personal && actor.departmentId === departmentId)) {
      throw new ForbiddenException({ code: 'AUTH_SCOPE_DENIED', message: 'Bạn không có quyền truy cập đơn vị này.' });
    }
  }
  private safeFilters(query: BscReportFilterDto) { return { viewScope: query.viewScope, cycleId: query.cycleId, year: query.year, quarter: query.quarter, month: query.month, departmentId: query.departmentId, employeeId: query.employeeId, workGroupId: query.workGroupId, planStatus: query.planStatus, evaluationStatus: query.evaluationStatus, finalGrade: query.finalGrade, search: query.search?.slice(0, 100) }; }
  private statusLabel(status: string) { return WORKFLOW_STATUS_LABELS[status] ?? status; }
}
