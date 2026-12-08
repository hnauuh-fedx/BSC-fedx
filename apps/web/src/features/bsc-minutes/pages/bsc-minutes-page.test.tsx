import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { useAuth } from '../../auth/hooks/use-auth';
import { departmentBscApi } from '../../department-bsc/department-bsc.service';
import { reportsApi } from '../../reports/reports-api';
import { REPORT_GRADE_OPTIONS } from '../../reports/report-test-fixtures';
import { bscMinutesApi } from '../bsc-minutes-api';
import type { BscMinutes, SaveBscMinutesInput } from '../bsc-minutes.types';
import { exportMinutesToPdf } from '../bsc-minutes-pdf';
import { BscMinutesPage } from './bsc-minutes-page';

vi.mock('../../auth/hooks/use-auth', () => ({ useAuth: vi.fn() }));
vi.mock('../../auth/components/permission-gate', () => ({ PermissionGate: ({ children }: React.PropsWithChildren) => <>{children}</> }));
vi.mock('../../department-bsc/department-bsc.service', () => ({
  departmentBscApi: { list: vi.fn() },
  DEPARTMENT_BSC_PERMISSIONS: { VIEW: 'bsc.department.view' },
}));
vi.mock('../../reports/reports-api', () => ({ reportsApi: { options: vi.fn(), list: vi.fn() } }));
vi.mock('../bsc-minutes-api', () => ({ bscMinutesApi: { list: vi.fn(), detail: vi.fn(), byCycle: vi.fn(), approvedAdditions: vi.fn(), create: vi.fn(), update: vi.fn(), recordOutput: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), info: vi.fn() } }));
vi.mock('../bsc-minutes-pdf', () => ({ exportMinutesToPdf: vi.fn().mockResolvedValue(undefined) }));

const storedMinutes = (input: SaveBscMinutesInput, overrides: Partial<BscMinutes> = {}): BscMinutes => ({
  id: 'minutes-1', cycle_id: input.cycleId, minutes_number: input.number, issue_place: input.issuePlace,
  meeting_date: `${input.date}T00:00:00.000Z`, start_time: input.startTime, end_time: input.endTime,
  meeting_location: input.location, chair_name: input.chairName, secretary_name: input.secretaryName,
  absent_count: input.absentCount, subject: input.subject, meeting_content: input.meetingContent,
  next_month_assignment: input.nextMonthAssignment, conclusion: input.conclusion, snapshot: input.snapshot,
  version: input.expectedVersion ? input.expectedVersion + 1 : 1, print_count: 0, pdf_export_count: 0,
  last_printed_at: null, last_pdf_exported_at: null, created_at: '2026-08-12T00:00:00.000Z', updated_at: '2026-08-12T00:00:00.000Z',
  bsc_cycles: { id: input.cycleId, code: 'T7', name: 'Tháng 7/2026', year: 2026, month: 7, status: 'OPEN' },
  creator: { id: 'director-1', employee_code: 'GD01', full_name: 'Giám đốc' },
  updater: { id: 'director-1', employee_code: 'GD01', full_name: 'Giám đốc' },
  ...overrides,
});

const supplementSaved = () => storedMinutes({
  cycleId: 'cycle-1', number: '85', issuePlace: 'Vĩnh Long', date: '2026-07-31', startTime: '09:00', endTime: '11:00',
  location: 'Phòng họp A', chairName: 'Chủ trì đã lưu', secretaryName: 'Thư ký đã lưu', absentCount: 1,
  subject: 'Biên bản đã lưu', meetingContent: 'Nội dung cũ', nextMonthAssignment: 'Chỉ tiêu cũ', conclusion: 'Kết luận cũ',
  snapshot: {
    rows: [{ id: 'old-individual', employeeName: 'Nhân viên cũ', selfScore: '88', selfGrade: 'B', unitScore: '90', unitGrade: 'A', explanation: 'Giải thích cũ' }],
    collectiveRows: [{ id: 'old-collective', departmentName: 'Phòng cũ', selfScore: '80', selfGrade: 'B', unitScore: '85', unitGrade: 'B', explanation: 'Thuyết minh phòng cũ' }],
  },
});
const supplementRows = () => ({
  rows: [{ id: 'new-individual', employeeName: 'Nhân viên bổ sung', departmentId: 'department-1', departmentName: 'Marketing', selfScore: '99', selfGrade: 'A', unitScore: '99', unitGrade: 'A', explanation: '' }],
  collectiveRows: [{ id: 'new-collective', departmentName: 'Phòng bổ sung', selfScore: '88', selfGrade: 'B', unitScore: '89', unitGrade: 'B', explanation: 'Nhận xét mới' }],
});

describe('BscMinutesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'director-1', employeeCode: 'GD01', fullName: 'Giám đốc', email: 'director@example.com', status: 'ACTIVE',
        roles: [{ code: 'DIRECTOR', scopeType: 'GLOBAL', scopeId: null, permissions: ['bsc.minutes.create', 'bsc.department.view'] }], permissions: ['bsc.minutes.create', 'bsc.department.view'],
      },
      isAuthenticated: true, isLoading: false, status: 'authenticated', login: vi.fn(), logout: vi.fn(), getAccessToken: vi.fn(),
    });
    vi.mocked(reportsApi.options).mockResolvedValue({
      capabilities: { canViewPersonal: false, canViewManagement: true, canExportPersonal: false, canExportManagement: true, defaultScope: 'MANAGEMENT' },
      grades: REPORT_GRADE_OPTIONS,
      cycles: [{ id: 'cycle-1', code: 'T7', name: 'Tháng 7/2026', year: 2026, month: 7, status: 'OPEN' }],
      departments: [{ id: 'department-1', name: 'Marketing' }, { id: 'department-2', name: 'Kinh doanh' }],
      employees: [
        { id: 'employee-1', employee_code: 'NV01', full_name: 'Nguyễn Văn A', department_id: 'department-1' },
        { id: 'employee-2', employee_code: 'NV02', full_name: 'Trần Thị B', department_id: 'department-2' },
      ],
    });
    vi.mocked(reportsApi.list).mockResolvedValue({
      items: [{
        workGroupName: 'Điều phối kỹ thuật',
        id: 'bsc-1', bscCode: 'BSC-1', employeeId: 'employee-1', employeeCode: 'NV01', employeeName: 'Nguyễn Văn A',
        departmentId: 'department-1', departmentName: 'Marketing', positionName: 'Nhân viên', directManagerName: 'Trưởng phòng',
        cycleId: 'cycle-1', cycleCode: 'T7', cycleName: 'Tháng 7/2026', planStatus: 'APPROVED', evaluationStatus: 'APPROVED',
        totalWeight: '100', kpiCount: 5, officialScore: '94', officialGrade: 'A', planApprovedAt: null, evaluationApprovedAt: '2026-07-20T00:00:00.000Z',
      }, {
        id: 'bsc-2', bscCode: 'BSC-2', employeeId: 'employee-2', employeeCode: 'NV02', employeeName: 'Trần Thị B',
        departmentId: 'department-2', departmentName: 'Kinh doanh', positionName: 'Nhân viên', directManagerName: 'Trưởng phòng',
        cycleId: 'cycle-1', cycleCode: 'T7', cycleName: 'Tháng 7/2026', planStatus: 'APPROVED', evaluationStatus: 'APPROVED',
        totalWeight: '100', kpiCount: 4, officialScore: '102', officialGrade: 'A+', planApprovedAt: null, evaluationApprovedAt: '2026-07-20T00:00:00.000Z',
      }],
      page: 1, limit: 100, total: 2,
    });
    vi.mocked(departmentBscApi.list).mockResolvedValue({
      items: [{
        id: 'department-bsc-1', bsc_code: 'DBSC-MKT', cycle_id: 'cycle-1', department_id: 'department-1',
        responsible_manager_id: 'manager-1', reviewer_id: 'director-1', source_bsc_id: null,
        manager_comment: 'Hoàn thành kế hoạch phòng', director_comment: 'Giữ nguyên xếp loại',
        plan_status: 'APPROVED', evaluation_status: 'APPROVED', plan_submitted_at: null, plan_approved_at: null,
        evaluation_submitted_at: null, evaluation_approved_at: '2026-07-20T00:00:00.000Z', total_score: 96,
        final_score: 96, final_grade: 'A', created_at: '2026-07-01T00:00:00.000Z', updated_at: '2026-07-20T00:00:00.000Z',
        bsc_cycles: { id: 'cycle-1', code: 'T7', name: 'Tháng 7/2026', year: 2026, month: 7, status: 'OPEN' },
        departments: { id: 'department-1', code: 'MKT', name: 'Marketing' },
        responsible_manager: { id: 'manager-1', employee_code: 'TP01', full_name: 'Trưởng phòng Marketing' },
        reviewer: { id: 'director-1', employee_code: 'GD01', full_name: 'Giám đốc' },
        department_bsc_items: [], department_bsc_status_histories: [], department_bsc_reviews: [], goal_groups: [],
      }],
      page: 1, limit: 100, total: 1,
    });
    vi.mocked(bscMinutesApi.create).mockImplementation(async (input) => storedMinutes(input));
    vi.mocked(bscMinutesApi.byCycle).mockResolvedValue(null);
    vi.mocked(bscMinutesApi.approvedAdditions).mockResolvedValue({ rows: [], collectiveRows: [] });
    vi.mocked(bscMinutesApi.detail).mockImplementation(async () => { throw new Error('Biên bản không tồn tại trong test này.'); });
    vi.mocked(bscMinutesApi.update).mockImplementation(async (_id, input) => storedMinutes(input));
    vi.mocked(bscMinutesApi.recordOutput).mockImplementation(async (_id, type) => storedMinutes({
      cycleId: 'cycle-1', number: '63', issuePlace: 'Vĩnh Long', date: '2026-08-12', startTime: '08:00', endTime: '10:00',
      location: 'B11.204', chairName: 'Hồ Minh Hải', secretaryName: 'Huỳnh Phương Linh', absentCount: 0,
      subject: '', meetingContent: '', nextMonthAssignment: '', conclusion: '', snapshot: { rows: [], collectiveRows: [] },
    }, type === 'PRINT' ? { print_count: 1 } : { pdf_export_count: 1 }));
    vi.mocked(bscMinutesApi.list).mockResolvedValue({ items: [], page: 1, limit: 100, total: 0 });
  });

  it('prefills the director meeting template from approved BSC results', async () => {
    render(<BscMinutesPage />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Biên bản họp đánh giá BSC' })).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'Nơi họp' })).toHaveValue('B11.204');
    expect(screen.getByRole('textbox', { name: 'Chủ trì' })).toHaveValue('Hồ Minh Hải');
    expect(screen.getByRole('textbox', { name: 'Thư ký' })).toHaveValue('Huỳnh Phương Linh');
    expect(screen.getByRole('textbox', { name: 'Địa điểm lập biên bản' })).toHaveValue('Vĩnh Long');
    expect((await screen.findAllByRole('cell', { name: 'Nguyễn Văn A' }))[0]).toBeVisible();
    expect((await screen.findAllByRole('cell', { name: 'Trần Thị B' }))[0]).toBeVisible();
    expect(screen.queryByRole('combobox', { name: 'Phòng ban' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Tên đơn vị' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Thành viên vắng và lý do' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('cell', { name: '94' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('cell', { name: 'A' }).length).toBeGreaterThan(0);
    expect((await screen.findAllByText('Tập thể · Marketing')).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('cell', { name: '96' }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('cell', { name: 'Giữ nguyên xếp loại' }).length).toBeGreaterThan(0);
    expect(screen.getByRole('article', { name: 'Bản in biên bản đánh giá BSC' })).toHaveTextContent('Marketing');
    await waitFor(() => expect(reportsApi.list).toHaveBeenCalledWith(expect.objectContaining({
      cycleId: 'cycle-1', evaluationStatus: 'APPROVED', limit: 100,
    })));
    expect(vi.mocked(reportsApi.list).mock.calls[0][0]).not.toHaveProperty('departmentId');
    expect(departmentBscApi.list).toHaveBeenCalledWith({
      cycleId: 'cycle-1', evaluationStatus: 'APPROVED', page: 1, limit: 100,
    });
  });

  it('restores the meeting defaults when resetting the form', async () => {
    const user = userEvent.setup();
    render(<BscMinutesPage />);

    const location = await screen.findByRole('textbox', { name: 'Nơi họp' });
    const chair = screen.getByRole('textbox', { name: 'Chủ trì' });
    const secretary = screen.getByRole('textbox', { name: 'Thư ký' });
    await user.clear(location);
    await user.type(location, 'Phòng khác');
    await user.clear(chair);
    await user.type(chair, 'Chủ trì khác');
    await user.clear(secretary);
    await user.type(secretary, 'Thư ký khác');

    await user.click(screen.getByRole('button', { name: 'Làm lại' }));

    expect(location).toHaveValue('B11.204');
    expect(chair).toHaveValue('Hồ Minh Hải');
    expect(secretary).toHaveValue('Huỳnh Phương Linh');
  });

  it('opens a previously saved snapshot without replacing it with current report data', async () => {
    const user = userEvent.setup();
    const saved = storedMinutes({
      cycleId: 'cycle-1', number: '72', issuePlace: 'Vĩnh Long', date: '2026-07-31', startTime: '09:00', endTime: '11:00',
      location: 'Phòng họp A', chairName: 'Hồ Minh Hải', secretaryName: 'Huỳnh Phương Linh', absentCount: 1,
      subject: 'Biên bản đã lưu', meetingContent: 'Nội dung snapshot', nextMonthAssignment: 'Chỉ tiêu snapshot', conclusion: 'Kết luận snapshot',
      snapshot: { rows: [{ id: 'bsc-1', employeeName: 'Tên trong snapshot', selfScore: '88', selfGrade: 'B', unitScore: '90', unitGrade: 'A', explanation: 'Giữ nguyên' }], collectiveRows: [] },
    });
    vi.mocked(bscMinutesApi.list).mockResolvedValue({ items: [saved], page: 1, limit: 100, total: 1 });
    vi.mocked(bscMinutesApi.detail).mockResolvedValue(saved);
    render(<BscMinutesPage />);

    await user.click(await screen.findByRole('button', { name: 'Biên bản đã lưu' }));
    expect(await screen.findByRole('dialog', { name: 'Biên bản đã lưu' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Mở' }));

    expect(screen.getByRole('spinbutton', { name: 'Số biên bản' })).toHaveValue(72);
    expect(screen.getByRole('textbox', { name: 'Thư ký' })).toHaveValue('Huỳnh Phương Linh');
    expect(screen.getAllByText('Tên trong snapshot').length).toBeGreaterThan(0);
    expect(screen.getByText('Đã lưu')).toBeVisible();
  });

  it('allows view-only users to open saved minutes without create actions', async () => {
    const user = userEvent.setup();
    const saved = storedMinutes({
      cycleId: 'cycle-1', number: '73', issuePlace: 'Vĩnh Long', date: '2026-07-31', startTime: '09:00', endTime: '11:00',
      location: 'Phòng họp A', chairName: 'Hồ Minh Hải', secretaryName: 'Huỳnh Phương Linh', absentCount: 0,
      subject: 'Biên bản chỉ xem', meetingContent: 'Nội dung', nextMonthAssignment: 'Chỉ tiêu', conclusion: 'Kết luận',
      snapshot: { rows: [], collectiveRows: [] },
    });
    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'viewer-1', employeeCode: 'VIEW01', fullName: 'Người xem', email: 'viewer@example.com', status: 'ACTIVE',
        roles: [{ code: 'DIRECTOR', scopeType: 'GLOBAL', scopeId: null, permissions: ['bsc.minutes.view'] }], permissions: ['bsc.minutes.view'],
      },
      isAuthenticated: true, isLoading: false, status: 'authenticated', login: vi.fn(), logout: vi.fn(), getAccessToken: vi.fn(),
    });
    vi.mocked(bscMinutesApi.list).mockResolvedValue({ items: [saved], page: 1, limit: 100, total: 1 });
    vi.mocked(bscMinutesApi.detail).mockResolvedValue(saved);

    render(<BscMinutesPage />);

    expect(await screen.findByRole('dialog', { name: 'Biên bản đã lưu' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Mở' }));
    expect(screen.getByRole('spinbutton', { name: 'Số biên bản' })).toHaveValue(73);
    expect(screen.getByRole('spinbutton', { name: 'Số biên bản' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Lưu biên bản' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'In biên bản' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Bổ sung BSC đã duyệt' })).not.toBeInTheDocument();
    expect(reportsApi.options).not.toHaveBeenCalled();
  });

  it('prints the completed minutes from the shared template', async () => {
    const user = userEvent.setup();
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    render(<BscMinutesPage />);

    await screen.findAllByRole('cell', { name: 'Nguyễn Văn A' });
    await user.type(screen.getByRole('spinbutton', { name: 'Số biên bản' }), '63');
    fireEvent.change(screen.getByRole('textbox', { name: 'Thư ký' }), { target: { value: 'Nguyễn Thị C' } });
    await user.type(screen.getByRole('textbox', { name: 'Giao chỉ tiêu tháng tới' }), 'Kèm theo bảng BSC của cá nhân và đơn vị.');
    await user.type(screen.getByRole('textbox', { name: 'Kết luận' }), 'Nội dung Biên bản đã được thông qua.');

    const printedMinutes = screen.getByRole('article', { name: 'Bản in biên bản đánh giá BSC' });
    expect(screen.getByRole('cell', { name: 'Điều phối kỹ thuật' })).toBeVisible();
    expect(printedMinutes).not.toHaveTextContent('Điều phối kỹ thuật');
    expect(printedMinutes).not.toHaveTextContent('Nhóm công việc');
    expect(printedMinutes).toHaveTextContent('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM');
    expect(printedMinutes).toHaveTextContent('CÔNG TY TNHH MTV CÔNG NGHỆ FEDX');
    expect(printedMinutes.querySelectorAll('.minutes-print-heading-line')).toHaveLength(3);
    expect(printedMinutes).toHaveTextContent('Số: 63 / BB-FEDX');
    expect(printedMinutes).toHaveTextContent('Tại B11.204');
    expect(printedMinutes).toHaveTextContent('Nguyễn Thị C');
    expect(printedMinutes).toHaveTextContent('Kèm theo bảng BSC của cá nhân và đơn vị.');
    expect(printedMinutes).toHaveTextContent('Nội dung Biên bản đã được thông qua.');
    await user.click(screen.getByRole('button', { name: 'In biên bản' }));

    await waitFor(() => expect(bscMinutesApi.create).toHaveBeenCalledWith(expect.objectContaining({
      number: '63', secretaryName: 'Nguyễn Thị C', snapshot: expect.objectContaining({ rows: expect.any(Array) }),
    })));
    expect(vi.mocked(bscMinutesApi.create).mock.calls[0][0].snapshot.rows[0]).not.toHaveProperty('workGroupName');
    expect(bscMinutesApi.recordOutput).toHaveBeenCalledWith('minutes-1', 'PRINT');
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('keeps individual results visible when department BSC loading fails', async () => {
    vi.mocked(departmentBscApi.list).mockRejectedValueOnce(new Error('Không thể tải BSC phòng ban'));

    render(<BscMinutesPage />);

    expect((await screen.findAllByRole('cell', { name: 'Nguyễn Văn A' }))[0]).toBeVisible();
    expect(await screen.findByText('Không thể tải BSC phòng ban')).toBeVisible();
    expect(screen.getByRole('button', { name: 'In biên bản' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Lưu PDF' })).toBeDisabled();
    expect(screen.queryByRole('article', { name: 'Bản in biên bản đánh giá BSC' })).not.toBeInTheDocument();
  });

  it('loads every department BSC page for the selected cycle', async () => {
    vi.mocked(departmentBscApi.list).mockImplementation(async (params) => ({
      items: [], page: Number(params?.page), limit: 100, total: 101,
    }));

    render(<BscMinutesPage />);

    await waitFor(() => expect(departmentBscApi.list).toHaveBeenCalledWith({
      cycleId: 'cycle-1', evaluationStatus: 'APPROVED', page: 2, limit: 100,
    }));
  });

  it('blocks export while changing cycles and ignores a stale response', async () => {
    const user = userEvent.setup();
    vi.mocked(reportsApi.options).mockResolvedValue({
      capabilities: { canViewPersonal: false, canViewManagement: true, canExportPersonal: false, canExportManagement: true, defaultScope: 'MANAGEMENT' },
      grades: REPORT_GRADE_OPTIONS,
      cycles: [
        { id: 'cycle-1', code: 'T7', name: 'Tháng 7/2026', year: 2026, month: 7, status: 'OPEN' },
        { id: 'cycle-2', code: 'T8', name: 'Tháng 8/2026', year: 2026, month: 8, status: 'LOCKED' },
      ],
      departments: [], employees: [],
    });
    let rejectStale!: (reason: Error) => void;
    const staleRequest = new Promise<Awaited<ReturnType<typeof reportsApi.list>>>((_, reject) => { rejectStale = reject; });
    let resolveCurrent!: (value: Awaited<ReturnType<typeof reportsApi.list>>) => void;
    const currentRequest = new Promise<Awaited<ReturnType<typeof reportsApi.list>>>((resolve) => { resolveCurrent = resolve; });
    vi.mocked(reportsApi.list).mockImplementation((params) => params?.cycleId === 'cycle-1'
      ? staleRequest
      : currentRequest);

    render(<BscMinutesPage />);
    await user.click(await screen.findByRole('combobox', { name: 'Kỳ BSC' }));
    await user.click(screen.getByRole('option', { name: 'Tháng 8/2026' }));

    expect(screen.getByRole('button', { name: 'In biên bản' })).toBeDisabled();
    await act(async () => { resolveCurrent({ items: [], page: 1, limit: 100, total: 0 }); });
    await waitFor(() => expect(screen.getByRole('button', { name: 'In biên bản' })).toBeEnabled());
    await act(async () => { rejectStale(new Error('Phản hồi cũ không được hiển thị')); });
    expect(screen.queryByText('Phản hồi cũ không được hiển thị')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'In biên bản' })).toBeEnabled();
  });

  it('downloads the completed minutes as a PDF file', async () => {
    const user = userEvent.setup();
    render(<BscMinutesPage />);

    await screen.findAllByRole('cell', { name: 'Nguyễn Văn A' });
    await user.type(screen.getByRole('spinbutton', { name: 'Số biên bản' }), '63');
    await user.click(screen.getByRole('button', { name: 'Lưu PDF' }));

    await waitFor(() => expect(exportMinutesToPdf).toHaveBeenCalledWith(
      expect.objectContaining({ number: '63', rows: expect.arrayContaining([expect.objectContaining({ employeeName: 'Nguyễn Văn A' })]) }),
      'bien-ban-T7-63.pdf',
    ));
    expect(vi.mocked(exportMinutesToPdf).mock.calls[0][0].rows[0]).not.toHaveProperty('workGroupName');
    expect(bscMinutesApi.create).toHaveBeenCalled();
    await waitFor(() => expect(bscMinutesApi.recordOutput).toHaveBeenCalledWith('minutes-1', 'PDF'));
  });

  it('blocks saving, printing and PDF export without a minutes number', async () => {
    const user = userEvent.setup();
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    render(<BscMinutesPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu biên bản' })).toBeEnabled());
    for (const name of ['Lưu biên bản', 'In biên bản', 'Lưu PDF']) {
      await user.click(screen.getByRole('button', { name }));
      expect(screen.getByRole('spinbutton', { name: 'Số biên bản' })).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByRole('spinbutton', { name: 'Số biên bản' })).toHaveFocus();
    }
    expect(bscMinutesApi.create).not.toHaveBeenCalled();
    expect(bscMinutesApi.recordOutput).not.toHaveBeenCalled();
    expect(exportMinutesToPdf).not.toHaveBeenCalled();
    expect(print).not.toHaveBeenCalled();
    await user.type(screen.getByRole('spinbutton', { name: 'Số biên bản' }), '85');
    await user.click(screen.getByRole('button', { name: 'Lưu biên bản' }));
    await waitFor(() => expect(bscMinutesApi.create).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('spinbutton', { name: 'Số biên bản' })).toHaveAttribute('aria-invalid', 'false');
  });

  it('automatically opens the cycle minutes and keeps updating the same record after reload and restore', async () => {
    const user = userEvent.setup();
    const saved = storedMinutes({
      cycleId: 'cycle-1', number: '85', issuePlace: 'Vĩnh Long', date: '2026-07-31', startTime: '09:00', endTime: '11:00',
      location: 'Phòng họp A', chairName: 'Hồ Minh Hải', secretaryName: 'Huỳnh Phương Linh', absentCount: 0,
      subject: 'Đã lưu', meetingContent: 'Nội dung đã lưu', nextMonthAssignment: '', conclusion: 'Kết luận gốc',
      snapshot: { rows: [], collectiveRows: [] }, expectedVersion: 3,
    });
    vi.mocked(bscMinutesApi.byCycle).mockResolvedValue(saved);
    const view = render(<BscMinutesPage />);
    await waitFor(() => expect(screen.getByRole('spinbutton', { name: 'Số biên bản' })).toHaveValue(85));
    expect(screen.queryByRole('button', { name: 'Biên bản mới' })).not.toBeInTheDocument();
    expect(reportsApi.list).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Kết luận' }), { target: { value: 'Thay đổi chưa lưu' } });
    await user.click(screen.getByRole('button', { name: 'Khôi phục bản đã lưu' }));
    expect(screen.getByRole('textbox', { name: 'Kết luận' })).toHaveValue('Kết luận gốc');
    await user.click(screen.getByRole('button', { name: 'Lưu biên bản' }));
    await waitFor(() => expect(bscMinutesApi.update).toHaveBeenCalledWith(saved.id, expect.objectContaining({ expectedVersion: 4 })));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu biên bản' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Lưu biên bản' }));
    await waitFor(() => expect(bscMinutesApi.update).toHaveBeenLastCalledWith(saved.id, expect.objectContaining({ expectedVersion: 5 })));
    view.unmount();
    render(<BscMinutesPage />);
    await waitFor(() => expect(screen.getByRole('spinbutton', { name: 'Số biên bản' })).toHaveValue(85));
    await user.click(screen.getByRole('button', { name: 'Lưu biên bản' }));
    await waitFor(() => expect(bscMinutesApi.update).toHaveBeenCalledTimes(3));
    expect(bscMinutesApi.create).not.toHaveBeenCalled();
  });

  it('fails closed when the cycle minutes lookup fails', async () => {
    vi.mocked(bscMinutesApi.byCycle).mockRejectedValueOnce(new Error('Không thể tải biên bản của kỳ'));
    render(<BscMinutesPage />);
    expect(await screen.findByText('Không thể tải biên bản của kỳ')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Lưu biên bản' })).toBeDisabled();
    expect(reportsApi.list).not.toHaveBeenCalled();
  });

  it('opens the correct saved minutes when changing cycles and returning to the first cycle', async () => {
    const user = userEvent.setup();
    const options = await reportsApi.options();
    vi.mocked(reportsApi.options).mockResolvedValue({ ...options, cycles: [...options.cycles,
      { id: 'cycle-2', code: 'T8', name: 'Tháng 8/2026', year: 2026, month: 8, status: 'OPEN' },
    ] });
    vi.mocked(bscMinutesApi.byCycle).mockImplementation(async (cycleId) => storedMinutes({
      cycleId, number: cycleId === 'cycle-1' ? '85' : '86', issuePlace: 'Vĩnh Long', date: '2026-07-31',
      startTime: '08:00', endTime: '10:00', location: 'B11.204', chairName: 'Hồ Minh Hải', secretaryName: 'Huỳnh Phương Linh',
      absentCount: 0, subject: cycleId, meetingContent: '', nextMonthAssignment: '', conclusion: '',
      snapshot: { rows: [], collectiveRows: [] },
    }, { id: `minutes-${cycleId}` }));
    render(<BscMinutesPage />);
    await waitFor(() => expect(screen.getByRole('spinbutton', { name: 'Số biên bản' })).toHaveValue(85));
    await user.click(screen.getByRole('combobox', { name: 'Kỳ BSC' }));
    await user.click(screen.getByRole('option', { name: 'Tháng 8/2026' }));
    await waitFor(() => expect(screen.getByRole('spinbutton', { name: 'Số biên bản' })).toHaveValue(86));
    await user.click(screen.getByRole('button', { name: 'Lưu biên bản' }));
    await waitFor(() => expect(bscMinutesApi.update).toHaveBeenCalledWith('minutes-cycle-2', expect.objectContaining({ cycleId: 'cycle-2', number: '86' })));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu biên bản' })).toBeEnabled());
    await user.click(screen.getByRole('combobox', { name: 'Kỳ BSC' }));
    await user.click(screen.getByRole('option', { name: 'Tháng 7/2026' }));
    await waitFor(() => expect(screen.getByRole('spinbutton', { name: 'Số biên bản' })).toHaveValue(85));
    await user.click(screen.getByRole('button', { name: 'Lưu biên bản' }));
    await waitFor(() => expect(bscMinutesApi.update).toHaveBeenLastCalledWith('minutes-cycle-1', expect.objectContaining({ cycleId: 'cycle-1', number: '85' })));
    expect(bscMinutesApi.create).not.toHaveBeenCalled();
  });

  it('reloads the existing cycle minutes after a concurrent create conflict', async () => {
    const user = userEvent.setup();
    render(<BscMinutesPage />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu biên bản' })).toBeEnabled());
    await user.type(screen.getByRole('spinbutton', { name: 'Số biên bản' }), '85');
    vi.mocked(bscMinutesApi.create).mockRejectedValueOnce(new Error('Kỳ BSC này đã có biên bản.'));
    vi.mocked(bscMinutesApi.byCycle).mockResolvedValue(storedMinutes({
      cycleId: 'cycle-1', number: '86', issuePlace: 'Vĩnh Long', date: '2026-07-31', startTime: '08:00', endTime: '10:00',
      location: 'B11.204', chairName: 'Hồ Minh Hải', secretaryName: 'Huỳnh Phương Linh', absentCount: 0,
      subject: '', meetingContent: '', nextMonthAssignment: '', conclusion: 'Đã lưu ở phiên khác',
      snapshot: { rows: [], collectiveRows: [] },
    }));
    await user.click(screen.getByRole('button', { name: 'Lưu biên bản' }));
    expect(await screen.findByText('Kỳ BSC này đã có biên bản.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Thử lại' }));
    await waitFor(() => expect(screen.getByRole('spinbutton', { name: 'Số biên bản' })).toHaveValue(86));
    await user.click(screen.getByRole('button', { name: 'Lưu biên bản' }));
    await waitFor(() => expect(bscMinutesApi.update).toHaveBeenCalledTimes(1));
    expect(bscMinutesApi.create).toHaveBeenCalledTimes(1);
  });

  it('supplements both kinds of approved BSC once, preserves edits and saves the same minutes', async () => {
    const user = userEvent.setup();
    const saved = supplementSaved();
    vi.mocked(bscMinutesApi.byCycle).mockResolvedValue(saved);
    vi.mocked(bscMinutesApi.approvedAdditions).mockResolvedValue(supplementRows());
    render(<BscMinutesPage />);
    await screen.findByRole('button', { name: 'Bổ sung BSC đã duyệt' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Kết luận' }), { target: { value: 'Kết luận đang nhập' } });
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Điểm đơn vị đánh giá Nhân viên cũ' }), { target: { value: '91' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Thuyết minh Nhân viên cũ' }), { target: { value: 'Giải thích đang nhập' } });
    await user.click(screen.getByRole('button', { name: 'Bổ sung BSC đã duyệt' }));
    expect(bscMinutesApi.approvedAdditions).toHaveBeenCalledWith(saved.id);
    expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('1 BSC cá nhân và 1 BSC phòng ban'));
    expect(screen.getByRole('textbox', { name: 'Kết luận' })).toHaveValue('Kết luận đang nhập');
    expect(screen.getByRole('spinbutton', { name: 'Điểm đơn vị đánh giá Nhân viên cũ' })).toHaveValue(91);
    expect(screen.getByRole('textbox', { name: 'Thuyết minh Nhân viên cũ' })).toHaveValue('Giải thích đang nhập');
    expect(screen.getByText('Có thay đổi chưa lưu')).toBeVisible();
    expect(bscMinutesApi.update).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Bổ sung BSC đã duyệt' }));
    expect(toast.info).toHaveBeenCalledWith('Không có BSC đã duyệt cần bổ sung.');
    await user.click(screen.getByRole('button', { name: 'Lưu biên bản' }));
    await waitFor(() => expect(bscMinutesApi.update).toHaveBeenCalledTimes(1));
    const [id, input] = vi.mocked(bscMinutesApi.update).mock.calls[0];
    expect(id).toBe(saved.id);
    expect(input).toMatchObject({ number: '85', chairName: 'Chủ trì đã lưu', secretaryName: 'Thư ký đã lưu', meetingContent: 'Nội dung cũ', conclusion: 'Kết luận đang nhập', expectedVersion: saved.version });
    expect(input.snapshot.rows).toHaveLength(2);
    expect(input.snapshot.collectiveRows).toHaveLength(2);
    expect(input.snapshot.rows[0]).toMatchObject({ id: 'old-individual', selfScore: '88', unitScore: '91', explanation: 'Giải thích đang nhập' });
    expect(input.snapshot.collectiveRows[0]).toEqual(saved.snapshot.collectiveRows[0]);
    expect(input.snapshot.rows[1]).toEqual(supplementRows().rows[0]);
    expect(input.snapshot.collectiveRows[1]).toEqual(supplementRows().collectiveRows[0]);
    expect(bscMinutesApi.create).not.toHaveBeenCalled();
  });

  it('restores the saved minutes after discarding unsaved additions', async () => {
    const user = userEvent.setup();
    vi.mocked(bscMinutesApi.byCycle).mockResolvedValue(supplementSaved());
    vi.mocked(bscMinutesApi.approvedAdditions).mockResolvedValue(supplementRows());
    render(<BscMinutesPage />);
    await user.click(await screen.findByRole('button', { name: 'Bổ sung BSC đã duyệt' }));
    expect(screen.getByRole('spinbutton', { name: 'Điểm đơn vị đánh giá Nhân viên bổ sung' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Khôi phục bản đã lưu' }));
    expect(screen.queryByRole('spinbutton', { name: 'Điểm đơn vị đánh giá Nhân viên bổ sung' })).not.toBeInTheDocument();
    expect(screen.queryByText('Tập thể · Phòng bổ sung')).not.toBeInTheDocument();
    expect(screen.getByRole('spinbutton', { name: 'Điểm đơn vị đánh giá Nhân viên cũ' })).toHaveValue(90);
    expect(screen.getByText('Đã lưu')).toBeVisible();
    expect(bscMinutesApi.update).not.toHaveBeenCalled();
  });

  it('blocks conflicting actions during supplementation and preserves the form on failure', async () => {
    const user = userEvent.setup();
    vi.mocked(bscMinutesApi.byCycle).mockResolvedValue(supplementSaved());
    let reject!: (reason: Error) => void;
    vi.mocked(bscMinutesApi.approvedAdditions).mockReturnValueOnce(new Promise((_, rejectPromise) => { reject = rejectPromise; }));
    render(<BscMinutesPage />);
    await screen.findByRole('button', { name: 'Bổ sung BSC đã duyệt' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Kết luận' }), { target: { value: 'Không làm mất nội dung' } });
    await user.click(screen.getByRole('button', { name: 'Bổ sung BSC đã duyệt' }));
    for (const name of ['Đang bổ sung…', 'Lưu biên bản', 'Lưu PDF', 'In biên bản', 'Khôi phục bản đã lưu']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
    await act(async () => { reject(new Error('Không thể tải BSC mới')); });
    expect(await screen.findByText('Không thể tải BSC mới')).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'Kết luận' })).toHaveValue('Không làm mất nội dung');
    expect(screen.getByRole('button', { name: 'Bổ sung BSC đã duyệt' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Thử lại' }));
    await waitFor(() => expect(bscMinutesApi.approvedAdditions).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('textbox', { name: 'Kết luận' })).toHaveValue('Không làm mất nội dung');
    expect(bscMinutesApi.byCycle).toHaveBeenCalledTimes(1);
    expect(bscMinutesApi.update).not.toHaveBeenCalled();
  });
});
