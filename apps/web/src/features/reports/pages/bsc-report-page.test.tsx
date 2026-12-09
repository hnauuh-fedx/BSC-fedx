import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuth } from '../../auth/hooks/use-auth';
import { reportsApi } from '../reports-api';
import { REPORT_GRADE_OPTIONS } from '../report-test-fixtures';
import { ReportOptions } from '../reports.types';
import { BscReportPage } from './bsc-report-page';

vi.mock('../../auth/hooks/use-auth', () => ({ useAuth: vi.fn() }));
vi.mock('../reports-api', () => ({
  reportsApi: {
    options: vi.fn(),
    summary: vi.fn(),
    employeeResults: vi.fn(),
    list: vi.fn(),
    export: vi.fn(),
  },
}));

const row = {
  id: 'bsc-1',
  bscCode: 'BSC-HIDDEN',
  employeeId: 'employee-1',
  employeeCode: 'NV001',
  employeeName: 'Nguyễn Văn A',
  departmentId: 'department-1',
  departmentName: 'Marketing',
  positionName: 'Nhân viên',
  directManagerName: 'Trưởng phòng',
  cycleId: 'cycle-1',
  cycleCode: 'T7',
  cycleName: 'Tháng 7',
  planStatus: 'APPROVED',
  evaluationStatus: 'APPROVED',
  totalWeight: '100',
  kpiCount: 5,
  officialScore: '94',
  officialGrade: 'A',
  planApprovedAt: null,
  evaluationApprovedAt: null,
};

const summary = {
  totalBsc: 1,
  planStatusCounts: { DRAFT: 0, SUBMITTED: 0, RETURNED: 0, APPROVED: 1, REOPENED: 0 },
  evaluationStatusCounts: { NOT_STARTED: 0, DRAFT: 0, SUBMITTED: 0, RETURNED: 0, APPROVED: 1, REOPENED: 0 },
  pendingPlanReviews: 0,
  pendingEvaluationReviews: 0,
  pendingReopenRequests: 0,
  gradeDistribution: { D: 0, C: 0, B: 0, A: 1, 'A+': 0 },
  approvedAverageScore: '94',
  departmentProgress: [
    { departmentId: 'department-1', departmentName: 'Marketing', totalBsc: 1, approvedBsc: 1, completionPercentage: 100 },
  ],
  scoreTrend: [
    { cycleId: 'cycle-1', cycleName: 'Tháng 7', year: 2026, month: 7, approvedAverageScore: '94', approvedCount: 1 },
  ],
};

const personalOptions: ReportOptions = {
  capabilities: {
    canViewPersonal: true,
    canViewManagement: false,
    canExportPersonal: true,
    canExportManagement: false,
    defaultScope: 'PERSONAL',
  },
  grades: REPORT_GRADE_OPTIONS,
  cycles: [{ id: 'cycle-1', code: 'T7', name: 'Tháng 7', year: 2026, month: 7, status: 'OPEN' }],
  departments: [{ id: 'department-1', name: 'Marketing' }],
  employees: [{ id: 'employee-1', employee_code: 'NV001', full_name: 'Nguyễn Văn A', department_id: 'department-1' }],
};

function mockEmployeeChartWidth(width: number) {
  const measure = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.slot === 'employee-chart-rows') return new DOMRect(0, 0, width, 320);
    if (this.classList.contains('recharts-responsive-container') && this.parentElement?.closest('[data-slot="employee-chart-rows"]')) {
      return new DOMRect(0, 0, Number.parseFloat(this.parentElement.style.width), Number.parseFloat(this.parentElement.style.height));
    }
    return measure.call(this);
  });
}

describe('BscReportPage desktop report', () => {
  afterEach(() => vi.restoreAllMocks());

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'employee-1',
        employeeCode: 'NV001',
        fullName: 'Nguyễn Văn A',
        email: 'employee@example.test',
        departmentId: 'department-1',
        status: 'ACTIVE',
        roles: [],
        permissions: ['bsc.statistics.personal', 'bsc.report.export'],
      },
      isAuthenticated: true,
      isLoading: false,
      status: 'authenticated',
      login: vi.fn(),
      logout: vi.fn(),
      getAccessToken: vi.fn(() => 'token'),
    });
    vi.mocked(reportsApi.options).mockResolvedValue(personalOptions);
    vi.mocked(reportsApi.summary).mockResolvedValue(summary);
    vi.mocked(reportsApi.employeeResults).mockResolvedValue([]);
    vi.mocked(reportsApi.list).mockResolvedValue({ items: [row], page: 1, limit: 20, total: 1 });
  });

  const DetailProbe = () => <p>Chi tiết BSC đã mở: {useParams().id}</p>;
  const renderPage = () => render(
    <MemoryRouter initialEntries={['/reports/bsc']}>
      <Routes>
        <Route path="/reports/bsc" element={<BscReportPage/>}/>
        <Route path="/employee-bsc/:id" element={<DetailProbe/>}/>
      </Routes>
    </MemoryRouter>,
  );

  it('renders a personal overview without management-only filters', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Báo cáo BSC cá nhân' })).toBeVisible();
    expect(await screen.findByText('Điểm trung bình')).toBeVisible();
    expect(screen.getByText('94,00')).toBeVisible();
    expect(await screen.findByRole(
      'heading',
      { name: 'Xu hướng điểm BSC' },
      { timeout: 5_000 },
    )).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Phân bố xếp loại' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Tiến độ phê duyệt theo phòng ban' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Phòng ban')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Nhân viên')).not.toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'Phạm vi báo cáo' })).not.toBeInTheDocument();
    expect(reportsApi.summary).toHaveBeenCalledWith(expect.objectContaining({ viewScope: 'PERSONAL' }));
    expect(reportsApi.list).toHaveBeenCalledWith(expect.objectContaining({ viewScope: 'PERSONAL' }));
    expect(vi.mocked(reportsApi.summary).mock.calls[0][0]).not.toHaveProperty('sortBy');
    expect(reportsApi.list).toHaveBeenCalledWith(expect.objectContaining({ sortBy: 'created_at', sortOrder: 'desc' }));
  });

  it('lets a multi-scope user switch to the personal report', async () => {
    const user = userEvent.setup();
    vi.mocked(reportsApi.options).mockResolvedValue({
      ...personalOptions,
      capabilities: {
        canViewPersonal: true,
        canViewManagement: true,
        canExportPersonal: true,
        canExportManagement: true,
        defaultScope: 'MANAGEMENT',
      },
    });

    renderPage();

    await screen.findByRole('radiogroup', { name: 'Phạm vi báo cáo' });
    expect(screen.getByRole('radio', { name: 'Đơn vị phụ trách' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await userEvent.click(screen.getByRole('tab', { name: 'Danh sách BSC' }));
    expect(screen.getByLabelText('Phòng ban')).toBeVisible();
    expect(screen.getByLabelText('Nhân viên')).toBeVisible();

    await user.click(screen.getByRole('radio', { name: 'Cá nhân' }));

    await waitFor(() => expect(reportsApi.summary).toHaveBeenLastCalledWith(expect.objectContaining({ viewScope: 'PERSONAL' })));
    expect(reportsApi.options).toHaveBeenLastCalledWith({ viewScope: 'PERSONAL' });
    expect(screen.queryByLabelText('Phòng ban')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Nhân viên')).not.toBeInTheDocument();
  });

  it('shows export only for the selected scope capability', async () => {
    const user = userEvent.setup();
    vi.mocked(reportsApi.options).mockResolvedValue({
      ...personalOptions,
      capabilities: {
        canViewPersonal: true,
        canViewManagement: true,
        canExportPersonal: true,
        canExportManagement: false,
        defaultScope: 'MANAGEMENT',
      },
    });

    renderPage();

    await screen.findByRole('radiogroup', { name: 'Phạm vi báo cáo' });
    expect(screen.queryByRole('button', { name: 'Xuất Excel' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Cá nhân' }));
    expect(await screen.findByRole('button', { name: 'Xuất Excel' })).toBeVisible();
  });

  it('uses a searchable employee combobox and collapsible advanced filters for management', async () => {
    const user = userEvent.setup();
    vi.mocked(reportsApi.options).mockResolvedValue({
      ...personalOptions,
      capabilities: {
        canViewPersonal: true,
        canViewManagement: true,
        canExportPersonal: true,
        canExportManagement: true,
        defaultScope: 'MANAGEMENT',
      },
    });

    renderPage();

    await user.click(await screen.findByRole('tab', { name: 'Danh sách BSC' }));
    const employee = screen.getByRole('combobox', { name: 'Nhân viên' });
    await user.click(employee);
    await user.clear(employee);
    await user.type(employee, 'NV001');
    await user.click(await screen.findByRole('option', { name: /NV001/ }));
    await waitFor(() => expect(reportsApi.summary).toHaveBeenLastCalledWith(expect.objectContaining({ employeeId: 'employee-1' })));

    expect(screen.queryByLabelText('Trạng thái kế hoạch')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Bộ lọc nâng cao' }));
    expect(screen.getByLabelText('Trạng thái kế hoạch')).toBeVisible();
    await user.click(screen.getByLabelText('Xếp loại'));
    expect(await screen.findByRole('option', { name: 'D' })).toBeVisible();
    expect(screen.getByRole('option', { name: 'A++ (dữ liệu cũ)' })).toBeVisible();
  });

  it('retries scope-specific filter options after a request failure', async () => {
    const user = userEvent.setup();
    const managementOptions: ReportOptions = {
      ...personalOptions,
      capabilities: {
        canViewPersonal: true,
        canViewManagement: true,
        canExportPersonal: true,
        canExportManagement: true,
        defaultScope: 'MANAGEMENT',
      },
    };
    vi.mocked(reportsApi.options)
      .mockResolvedValueOnce(managementOptions)
      .mockRejectedValueOnce(new Error('Không thể tải bộ lọc phạm vi.'))
      .mockResolvedValue(managementOptions);

    renderPage();

    expect(await screen.findByText('Không thể tải bộ lọc phạm vi.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Thử lại' }));
    await waitFor(() => expect(reportsApi.options).toHaveBeenLastCalledWith(expect.objectContaining({ viewScope: 'MANAGEMENT', cycleId: 'cycle-1' })));
  });

  it('uses the scoped current cycle before loading reports when a future cycle is also open', async () => {
    const capabilities: ReportOptions['capabilities'] = {
      ...personalOptions.capabilities, canViewManagement: true, defaultScope: 'MANAGEMENT',
    };
    const futureCycle = { ...personalOptions.cycles[0], id: 'future-cycle', name: 'Kỳ tương lai', month: 8 };
    const cycles = [futureCycle, ...personalOptions.cycles];
    vi.mocked(reportsApi.options)
      .mockResolvedValueOnce({ ...personalOptions, capabilities, cycles })
      .mockResolvedValue({ ...personalOptions, capabilities, cycles, currentCycleId: 'cycle-1' });

    renderPage();
    await waitFor(() => expect(reportsApi.summary).toHaveBeenCalledWith(expect.objectContaining({
      viewScope: 'MANAGEMENT', cycleId: 'cycle-1',
    })));
    expect(reportsApi.summary).toHaveBeenCalledTimes(1);
  });

  it('plots scores on the grade scale and grades on the score scale with compact score labels', async () => {
    const user = userEvent.setup();
    mockEmployeeChartWidth(720);
    const first = {
      ...row, cycleYear: 2026, cycleMonth: 7, cycleStartDate: '2026-07-01T00:00:00.000Z', officialScore: '105.50',
    };
    const second = {
      ...first, id: 'bsc-2', employeeId: 'employee-2', employeeCode: 'NV002', employeeName: 'Trần Văn B',
      officialScore: '-20', officialGrade: 'D',
    };
    const draft = {
      ...first, id: 'bsc-3', cycleId: 'cycle-2', cycleName: 'Tháng 8', cycleMonth: 8,
      cycleStartDate: '2026-08-01T00:00:00.000Z',
      officialScore: null, officialGrade: null,
    };
    const zero = {
      ...draft, id: 'bsc-zero', employeeId: second.employeeId, employeeName: second.employeeName,
      employeeCode: second.employeeCode, officialScore: '0', officialGrade: 'D',
    };
    const last = {
      ...second, id: 'bsc-4', cycleId: 'cycle-4', cycleName: 'Tháng 10', cycleMonth: 10,
      cycleStartDate: '2026-10-01T00:00:00.000Z', officialScore: '112.00', officialGrade: 'A++',
    };
    vi.mocked(reportsApi.options).mockResolvedValue({
      ...personalOptions,
      capabilities: { ...personalOptions.capabilities, canViewManagement: true, defaultScope: 'MANAGEMENT' },
      employees: [...personalOptions.employees, {
        id: second.employeeId, employee_code: second.employeeCode, full_name: second.employeeName, department_id: second.departmentId,
      }],
    });
    vi.mocked(reportsApi.employeeResults).mockImplementation(async params =>
      params.employeeId === second.employeeId ? [last, zero, second] : [last, zero, second, draft, first]);
    render(
      <MemoryRouter initialEntries={['/reports/bsc?viewScope=MANAGEMENT&year=2026']}>
        <BscReportPage/>
      </MemoryRouter>,
    );

    const score = await screen.findByRole('region', { name: 'Điểm BSC theo nhân viên' });
    const grade = screen.getByRole('region', { name: 'Xếp loại BSC theo nhân viên' });
    for (const chart of [score, grade]) {
      expect(within(chart).getByRole('application')).toBeInTheDocument();
      expect(await within(chart).findByText('Nguyễn Văn A')).toBeVisible();
      expect(within(chart).getByText('Trần Văn B')).toBeVisible();
      expect(within(chart).getAllByRole('link')).toHaveLength(4);
      expect(within(chart).queryByRole('link', { name: /NV001 · T8\/2026/ })).not.toBeInTheDocument();
      expect(within(chart).queryByText('T9/2026')).not.toBeInTheDocument();
      const july = within(chart).getByRole('link', { name: /NV002 · T7\/2026/ });
      const august = within(chart).getByRole('link', { name: /NV002 · T8\/2026/ });
      const october = within(chart).getByRole('link', { name: /NV002 · T10\/2026/ });
      expect(within(october).getByText('T10/2026')).toBeVisible();
      expect(october).toHaveAttribute('href', '/employee-bsc/bsc-4');
      const labelX = (column: HTMLElement) => Number(column.querySelector('text')?.getAttribute('x'));
      expect(labelX(october) - labelX(august)).toBeCloseTo(labelX(august) - labelX(july));
      expect(labelX(august)).toBeGreaterThan(labelX(july));
      expect(Number(within(chart).getByText('Trần Văn B').closest('text')?.getAttribute('x')))
        .toBeCloseTo((labelX(july) + labelX(october)) / 2);
      const firstEmployee = within(chart).getByRole('link', { name: /NV001 · T7\/2026/ });
      expect(Number(within(chart).getByText('Nguyễn Văn A').closest('text')?.getAttribute('x'))).toBeCloseTo(labelX(firstEmployee));
    }

    const scoreColumn = within(score).getByRole('link', { name: /NV002 · T10\/2026/ });
    expect(within(scoreColumn).getByText('112')).toBeVisible();
    expect(within(score).getByText('105,50')).toBeVisible();
    expect(within(score).getByText('-20')).toBeVisible();
    expect(within(score).getByText('0')).toBeVisible();
    expect(within(score).queryByText('112,00')).not.toBeInTheDocument();
    expect(within(score).getByText('A++')).toBeVisible();
    expect(within(grade).getByText('112')).toBeVisible();
    expect(within(within(grade).getByRole('link', { name: /NV002 · T7\/2026/ })).getByText('D')).toBeVisible();
    expect(within(within(grade).getByRole('link', { name: /NV002 · T10\/2026/ })).getByText('A++')).toBeVisible();
    const valueY = (column: HTMLElement) => column.querySelector('text:last-of-type')?.getAttribute('y');
    expect(valueY(within(score).getByRole('link', { name: /NV002 · T7\/2026/ })))
      .toBe(valueY(within(score).getByRole('link', { name: /NV002 · T8\/2026/ })));
    expect(valueY(within(grade).getByRole('link', { name: /NV002 · T7\/2026/ })))
      .not.toBe(valueY(within(grade).getByRole('link', { name: /NV002 · T8\/2026/ })));

    const focus = screen.getByRole('button', { name: 'Trần Văn B · NV002' });
    expect(screen.getByRole('button', { name: 'Nguyễn Văn A · NV001' })).toBeVisible();
    await user.click(focus);
    expect(focus).toHaveAttribute('aria-pressed', 'true');
    expect(within(score).queryByText('Nguyễn Văn A')).not.toBeInTheDocument();
    expect(within(grade).getAllByRole('link')).toHaveLength(3);

    const employee = screen.getByRole('combobox', { name: 'Nhân viên' });
    await user.click(employee);
    await user.clear(employee);
    await user.type(employee, 'NV002');
    await user.click(await screen.findByRole('option', { name: /NV002/ }));
    await waitFor(() => expect(reportsApi.employeeResults).toHaveBeenLastCalledWith(expect.objectContaining({
      viewScope: 'MANAGEMENT', year: 2026, employeeId: second.employeeId,
    })));
    const filteredScore = await screen.findByRole('region', { name: 'Điểm BSC theo nhân viên' });
    expect(await within(filteredScore).findByText('Trần Văn B')).toBeVisible();
    expect(within(filteredScore).queryByText('Nguyễn Văn A')).not.toBeInTheDocument();
  });

  it('wraps all employees onto additional rows and compares scores on a shared scale', async () => {
    mockEmployeeChartWidth(350);
    vi.mocked(reportsApi.options).mockResolvedValue({
      ...personalOptions,
      capabilities: { ...personalOptions.capabilities, canViewManagement: true, defaultScope: 'MANAGEMENT' },
    });
    vi.mocked(reportsApi.employeeResults).mockResolvedValue(['An', 'Bình', 'Chi', 'Dũng', 'Giang'].map((suffix, index) => ({
      ...row,
      id: `wrapped-bsc-${index}`,
      employeeId: `wrapped-employee-${index}`,
      employeeCode: `NV100${index}`,
      employeeName: `Nguyễn Văn ${suffix}`,
      cycleYear: 2026,
      cycleMonth: 7,
      cycleStartDate: '2026-07-01T00:00:00.000Z',
      officialScore: index === 2 ? '118' : '94',
    })));
    renderPage();

    const score = await screen.findByRole('region', { name: 'Điểm BSC theo nhân viên' });
    const grade = screen.getByRole('region', { name: 'Xếp loại BSC theo nhân viên' });
    for (const chart of [score, grade]) {
      const chartRows = await within(chart).findAllByRole('application');
      expect(chartRows.map(chartRow => within(chartRow).getAllByRole('link').length)).toEqual([3, 2]);
      expect(within(chart).getByText('Nguyễn Văn Giang')).toBeVisible();
    }
    const firstScore = within(grade).getByRole('link', { name: /NV1000/ });
    const lastScore = within(grade).getByRole('link', { name: /NV1004/ });
    const valueY = (column: HTMLElement) => column.querySelector('text:last-of-type')?.getAttribute('y');
    expect(valueY(firstScore)).toBe(valueY(lastScore));
  });

  it('opens the filtered month from the quarterly trend', async () => {
    const user = userEvent.setup();
    vi.mocked(reportsApi.options).mockResolvedValue({
      ...personalOptions,
      capabilities: { ...personalOptions.capabilities, canViewManagement: true, defaultScope: 'MANAGEMENT' },
    });
    render(
      <MemoryRouter initialEntries={['/reports/bsc?viewScope=MANAGEMENT&year=2026&quarter=3&employeeId=employee-1']}>
        <BscReportPage/>
      </MemoryRouter>,
    );
    expect(await screen.findByText(/Quý 3\/2026/)).toBeVisible();
    await user.click(await screen.findByRole('button', { name: 'Xem BSC tháng 7' }));
    expect(screen.getByRole('tab', { name: 'Danh sách BSC' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(reportsApi.list).toHaveBeenLastCalledWith(expect.objectContaining({
      year: 2026, quarter: 3, month: 7, employeeId: 'employee-1',
    })));
  });

  it('shows the desktop table and opens detail from its accessible link', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('tab', { name: 'Danh sách BSC' }));
    const detailLink = await screen.findByRole('link', { name: 'Xem BSC của Nguyễn Văn A kỳ Tháng 7' });
    const reportRow = detailLink.closest('tr');
    expect(screen.queryByRole('columnheader', { name: 'Mã nhân viên' })).not.toBeInTheDocument();
    expect(screen.queryByText('NV001')).not.toBeInTheDocument();
    expect(screen.queryByText('BSC-HIDDEN')).not.toBeInTheDocument();
    expect(reportRow).not.toBeNull();

    await user.click(detailLink);
    expect(await screen.findByText('Chi tiết BSC đã mở: bsc-1')).toBeVisible();
  });
});
