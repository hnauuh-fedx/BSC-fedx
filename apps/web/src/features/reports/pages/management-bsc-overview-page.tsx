import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom';
import { ArrowRightIcon, DownloadIcon } from 'lucide-react';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '../../../components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../../components/ui/table';
import { PermissionGate } from '../../auth/components/permission-gate';
import { BscStatusBadge } from '../../employee-bsc/components/bsc-status-badge';
import { EmptyState, ErrorState, LoadingState, PageHeader, Pagination } from '../../organization/management-ui';
import {
  ManagementOverviewFilters,
  type ManagementOverviewFilterValues,
  OVERVIEW_ALL,
} from '../components/management-overview-filters';
import { reportQuery, reportsApi } from '../reports-api';
import { downloadReportExcel } from '../report-download';
import { reportScopeHeading, readReportPeriod, reportPeriodParams, writeReportPeriod, type ReportPeriod } from '../report-period';
import { formatReportScore } from '../report-format';
import type { ManagementDashboard, ReportOptions, ReportPage } from '../reports.types';

const MANAGEMENT_PERMISSIONS = ['bsc.statistics.unit', 'bsc.statistics.organization'];
const LIMIT = 20;
const MonthlyTrend = React.lazy(() => import('../components/bsc-report-charts').then(module => ({
  default: module.MonthlyReportTrend,
})));

type OverviewState = ManagementOverviewFilterValues & { page: number };

const initialState = (params: URLSearchParams): OverviewState => ({
  period: readReportPeriod(params),
  departmentId: params.get('departmentId') ?? OVERVIEW_ALL,
  workGroupId: params.get('workGroupId') ?? OVERVIEW_ALL,
  employeeId: params.get('employeeId') ?? OVERVIEW_ALL,
  search: params.get('search') ?? '',
  planStatus: params.get('planStatus') ?? OVERVIEW_ALL,
  evaluationStatus: params.get('evaluationStatus') ?? OVERVIEW_ALL,
  finalGrade: params.get('finalGrade') ?? OVERVIEW_ALL,
  page: Math.max(1, Number(params.get('page')) || 1),
});

const Metric: React.FC<{ label: string; value: number | string; description?: string }> = ({ label, value, description }) => (
  <Card size="sm">
    <CardHeader>
      <CardDescription title={description}>{label}</CardDescription>
      <CardTitle>{value}</CardTitle>
    </CardHeader>
  </Card>
);

const apiFilters = (state: ManagementOverviewFilterValues) => ({
  viewScope: 'MANAGEMENT',
  ...reportPeriodParams(state.period),
  departmentId: state.departmentId === OVERVIEW_ALL ? undefined : state.departmentId,
  workGroupId: state.workGroupId === OVERVIEW_ALL ? undefined : state.workGroupId,
  employeeId: state.employeeId === OVERVIEW_ALL ? undefined : state.employeeId,
  planStatus: state.planStatus === OVERVIEW_ALL ? undefined : state.planStatus,
  evaluationStatus: state.evaluationStatus === OVERVIEW_ALL ? undefined : state.evaluationStatus,
  finalGrade: state.finalGrade === OVERVIEW_ALL ? undefined : state.finalGrade,
  search: state.search.trim() || undefined,
});

export const ManagementBscOverviewPage: React.FC = () => {
  const [urlState, setUrlState] = useSearchParams();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const requestId = useRef(0);
  const urlSyncReady = useRef(false);
  const skipNextUrlWrite = useRef(false);
  const [state, setState] = useState<OverviewState>(() => initialState(urlState));
  const [debouncedSearch, setDebouncedSearch] = useState(state.search);
  const [options, setOptions] = useState<ReportOptions | null>(null);
  const [scopedEmployees, setScopedEmployees] = useState<ReportOptions['employees']>([]);
  const [defaultCycleId, setDefaultCycleId] = useState('');
  const [dashboard, setDashboard] = useState<ManagementDashboard | null>(null);
  const [page, setPage] = useState<ReportPage | null>(null);
  const [initialized, setInitialized] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    Promise.all([
      reportsApi.options({ viewScope: 'MANAGEMENT' }),
      reportsApi.dashboard({ viewScope: 'MANAGEMENT' }),
    ])
      .then(([nextOptions, initialDashboard]) => {
        if (!active) return;
        if (initialDashboard.kind !== 'MANAGEMENT') throw new Error('Tài khoản không có tổng quan đơn vị.');
        const nextDefaultCycleId = initialDashboard.currentCycle?.id
          ?? nextOptions.cycles.find(item => item.status === 'OPEN')?.id
          ?? nextOptions.cycles[0]?.id
          ?? '';
        setDefaultCycleId(nextDefaultCycleId);
        setOptions(nextOptions);
        setState(current => {
          const period = current.period;
          return period.mode === 'cycle' && !nextOptions.cycles.some(item => item.id === period.cycleId)
            ? { ...current, period: { mode: 'cycle', cycleId: nextDefaultCycleId } } : current;
        });
        setInitialized(true);
      })
      .catch(cause => {
        if (active) setError(cause instanceof Error ? cause.message : 'Không thể tải cấu hình tổng quan BSC.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [reload]);

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearch(state.search), 300);
    return () => window.clearTimeout(timeout);
  }, [state.search]);

  const { period, departmentId, employeeId, workGroupId, planStatus, evaluationStatus, finalGrade, page: pageNumber } = state;
  const filters = useMemo(() => apiFilters({
    period, departmentId, employeeId, workGroupId, planStatus, evaluationStatus, finalGrade, search: debouncedSearch,
  }), [debouncedSearch, period, departmentId, employeeId, workGroupId, planStatus, evaluationStatus, finalGrade]);

  useEffect(() => {
    if (!initialized) return;
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError('');
    Promise.all([
      reportsApi.dashboard(filters),
      reportsApi.list({ ...filters, page: pageNumber, limit: LIMIT, sortBy: 'created_at', sortOrder: 'desc' }),
    ])
      .then(([nextDashboard, nextPage]) => {
        if (currentRequest !== requestId.current) return;
        if (nextDashboard.kind !== 'MANAGEMENT') throw new Error('Tài khoản không có tổng quan đơn vị.');
        setDashboard(nextDashboard);
        setPage(nextPage);
      })
      .catch(cause => {
        if (currentRequest === requestId.current) {
          setError(cause instanceof Error ? cause.message : 'Không thể tải tổng quan BSC.');
        }
      })
      .finally(() => {
        if (currentRequest === requestId.current) setLoading(false);
      });
  }, [initialized, filters, pageNumber, reload]);

  useEffect(() => {
    if (!initialized) return;
    if (!urlSyncReady.current) {
      urlSyncReady.current = true;
      return;
    }
    if (navigationType !== 'POP') return;
    const next = initialState(urlState);
    const restoredPeriod = next.period;
    if (restoredPeriod.mode === 'cycle' && !options?.cycles.some(item => item.id === restoredPeriod.cycleId)) {
      next.period = { mode: 'cycle', cycleId: defaultCycleId };
    }
    setState(current => {
      if (JSON.stringify(current) === JSON.stringify(next)) return current;
      skipNextUrlWrite.current = true;
      return next;
    });
  }, [defaultCycleId, initialized, navigationType, options, urlState]);

  useEffect(() => {
    if (!initialized) return;
    if (skipNextUrlWrite.current) {
      skipNextUrlWrite.current = false;
      return;
    }
    const next = new URLSearchParams();
    writeReportPeriod(next, state.period);
    if (state.departmentId !== OVERVIEW_ALL) next.set('departmentId', state.departmentId);
    if (state.workGroupId !== OVERVIEW_ALL) next.set('workGroupId', state.workGroupId);
    if (state.employeeId !== OVERVIEW_ALL) next.set('employeeId', state.employeeId);
    if (state.search) next.set('search', state.search);
    if (state.planStatus !== OVERVIEW_ALL) next.set('planStatus', state.planStatus);
    if (state.evaluationStatus !== OVERVIEW_ALL) next.set('evaluationStatus', state.evaluationStatus);
    if (state.finalGrade !== OVERVIEW_ALL) next.set('finalGrade', state.finalGrade);
    if (state.page > 1) next.set('page', String(state.page));
    setUrlState(next, { replace: true });
  }, [initialized, setUrlState, state]);

  useEffect(() => {
    let active = true;
    setScopedEmployees([]);
    if (!initialized) return;
    reportsApi.options({
      viewScope: 'MANAGEMENT', ...reportPeriodParams(period),
      departmentId: departmentId === OVERVIEW_ALL ? undefined : departmentId,
      workGroupId: workGroupId === OVERVIEW_ALL ? undefined : workGroupId,
    }).then(result => {
      if (active) setScopedEmployees(result.employees);
    }).catch(cause => {
      if (active) setError(cause instanceof Error ? cause.message : 'Không thể tải nhân viên theo bộ lọc.');
    });
    return () => { active = false; };
  }, [initialized, period, departmentId, workGroupId, reload]);

  const updateFilter = (key: Exclude<keyof ManagementOverviewFilterValues, 'period'>, value: string) => {
    setState(current => {
      const next = { ...current, [key]: value, page: 1 };
      if (key === 'departmentId') next.workGroupId = OVERVIEW_ALL;
      if (key === 'workGroupId') {
        next.employeeId = OVERVIEW_ALL;
      }
      if (key === 'departmentId' && current.employeeId !== OVERVIEW_ALL) {
        const selectedEmployee = options?.employees.find(item => item.id === current.employeeId);
        if (value !== OVERVIEW_ALL && selectedEmployee?.department_id !== value) {
          next.employeeId = OVERVIEW_ALL;
        }
      }
      return next;
    });
  };

  const resetFilters = () => setState(current => ({
    ...current,
    period: { mode: 'cycle', cycleId: defaultCycleId },
    departmentId: OVERVIEW_ALL,
    workGroupId: OVERVIEW_ALL,
    employeeId: OVERVIEW_ALL,
    search: '',
    planStatus: OVERVIEW_ALL,
    evaluationStatus: OVERVIEW_ALL,
    finalGrade: OVERVIEW_ALL,
    page: 1,
  }));

  const activeFilterCount = [
    state.departmentId,
    state.workGroupId,
    state.employeeId,
    state.planStatus,
    state.evaluationStatus,
    state.finalGrade,
  ].filter(value => value !== OVERVIEW_ALL).length
    + (state.search ? 1 : 0)
    + (period.mode !== 'cycle' || period.cycleId && period.cycleId !== defaultCycleId ? 1 : 0);
  const changePeriod = (next: ReportPeriod) => setState(current => ({ ...current, period: next, page: 1 }));
  const openMonthList = (month: number) => {
    if (period.mode === 'cycle') return;
    navigate('/reports/bsc' + reportQuery({ ...filters, month, view: 'list' }));
  };

  const exportExcel = async () => {
    setExporting(true);
    setExportError('');
    try {
      await downloadReportExcel({ ...filters, sortBy: 'created_at', sortOrder: 'desc' });
    } catch (cause) {
      setExportError(cause instanceof Error ? cause.message : 'Không thể xuất Excel.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <PermissionGate anyOf={MANAGEMENT_PERMISSIONS} fallback={<main><ErrorState error="Bạn không có quyền xem tổng quan BSC theo đơn vị."/></main>}>
      <main className="flex flex-col gap-5">
        <PageHeader
          title="Tổng quan BSC đơn vị"
          description="Dữ liệu nhân sự và BSC được backend giới hạn theo quyền và phạm vi của tài khoản."
          action={<div className="flex flex-wrap gap-2">
            {options?.capabilities.canExportManagement && <Button variant="outline" disabled={exporting || loading || state.search.trim() !== debouncedSearch.trim()} onClick={() => void exportExcel()}>
              <DownloadIcon data-icon="inline-start"/>{exporting ? 'Đang xuất…' : 'Xuất Excel'}
            </Button>}
            <Button className="min-h-11 w-full md:min-h-0 md:w-auto" asChild><Link to="/management/bsc-reviews">Mở BSC chờ duyệt<ArrowRightIcon data-icon="inline-end"/></Link></Button>
          </div>}
        />

        {exportError && <ErrorState error={exportError}/>}
        {options && (
          <ManagementOverviewFilters
            options={options}
            values={state}
            employees={scopedEmployees}
            defaultCycleId={defaultCycleId}
            onPeriodChange={changePeriod}
            activeFilterCount={activeFilterCount}
            onChange={updateFilter}
            onReset={resetFilters}
          />
        )}

        {loading ? <LoadingState/> : error ? <ErrorState error={error} onRetry={() => setReload(value => value + 1)}/> : dashboard && page ? <>
          <Card>
            <CardHeader>
              <CardTitle>Thời gian báo cáo</CardTitle>
              <CardDescription>Phạm vi thống kê đang áp dụng cho toàn bộ trang tổng quan.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-3">
              <Badge variant="secondary">{reportScopeHeading(period, options, filters)}</Badge>
              <Badge variant="outline">
                {activeFilterCount > 0 ? `${activeFilterCount} bộ lọc đang áp dụng` : 'Toàn bộ dữ liệu trong thời gian đã chọn'}
              </Badge>
            </CardContent>
          </Card>

          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Chỉ số tổng quan">
            <Metric label="Nhân viên có BSC" value={dashboard.employeeCount ?? 0}/>
            <Metric label="Tổng số BSC" value={dashboard.totalBsc}/>
            <Metric label="Điểm trung bình đã duyệt" value={formatReportScore(dashboard.approvedAverageScore)}/>
            {period.mode === 'cycle' && dashboard.notCreated !== null && <Metric
              label="Chưa tạo BSC"
              value={dashboard.notCreated}
              description="Số nhân viên chưa có BSC trong kỳ được chọn."
            />}
            <Metric label="Chờ duyệt kế hoạch" value={dashboard.pendingPlanReviews}/>
            <Metric label="Kế hoạch bị trả lại" value={dashboard.planStatusCounts.RETURNED ?? 0}/>
            <Metric label="Kế hoạch đã duyệt" value={dashboard.planStatusCounts.APPROVED ?? 0}/>
            <Metric label="Chờ duyệt đánh giá" value={dashboard.pendingEvaluationReviews}/>
            <Metric label="Đánh giá bị trả lại" value={dashboard.evaluationStatusCounts.RETURNED ?? 0}/>
            <Metric label="Đánh giá đã duyệt" value={dashboard.evaluationStatusCounts.APPROVED ?? 0}/>
          </section>

          {period.mode !== 'cycle' && <Suspense fallback={<LoadingState/>}>
            <MonthlyTrend points={dashboard.scoreTrend} onMonthSelect={openMonthList}/>
          </Suspense>}

          {page.items.length === 0 ? <EmptyState message="Không có BSC phù hợp với bộ lọc hiện tại."/> : <>
            <div className="flex flex-col gap-3 md:hidden">{page.items.map(item => <Card key={item.id}>
              <CardHeader><CardTitle>{item.employeeName}</CardTitle><CardDescription>{item.employeeCode} · {item.departmentName} · {item.workGroupName ?? 'Chưa phân loại'}</CardDescription></CardHeader>
              <CardContent><dl><dt>Kỳ</dt><dd>{item.cycleName}</dd><dt>Kế hoạch</dt><dd><BscStatusBadge status={item.planStatus}/></dd><dt>Đánh giá</dt><dd><BscStatusBadge status={item.evaluationStatus}/></dd></dl></CardContent>
              <CardFooter><Button className="min-h-11 w-full" variant="outline" asChild><Link to={`/employee-bsc/${item.id}`}>Xem chi tiết</Link></Button></CardFooter>
            </Card>)}</div>
            <Card className="hidden md:flex">
              <CardHeader><CardTitle>BSC trong phạm vi quản lý</CardTitle><CardDescription>{page.total} BSC phù hợp.</CardDescription></CardHeader>
              <CardContent><Table>
                <TableHeader><TableRow><TableHead>Nhân viên</TableHead><TableHead>Mã nhân viên</TableHead><TableHead>Đơn vị</TableHead><TableHead>Nhóm công việc</TableHead><TableHead>Kỳ</TableHead><TableHead>Kế hoạch</TableHead><TableHead>Đánh giá</TableHead><TableHead className="text-right">Thao tác</TableHead></TableRow></TableHeader>
                <TableBody>{page.items.map(item => <TableRow key={item.id}>
                  <TableCell>{item.employeeName}</TableCell><TableCell>{item.employeeCode}</TableCell><TableCell>{item.departmentName}</TableCell><TableCell>{item.workGroupName ?? 'Chưa phân loại'}</TableCell><TableCell>{item.cycleName}</TableCell>
                  <TableCell><BscStatusBadge status={item.planStatus}/></TableCell><TableCell><BscStatusBadge status={item.evaluationStatus}/></TableCell>
                  <TableCell className="text-right"><Button variant="outline" size="sm" asChild><Link to={`/employee-bsc/${item.id}`}>Xem chi tiết</Link></Button></TableCell>
                </TableRow>)}</TableBody>
              </Table></CardContent>
            </Card>
          </>}
          <Pagination page={state.page} total={page.total} limit={LIMIT} onChange={value => setState(current => ({ ...current, page: value }))}/>
        </> : !error && <EmptyState/>}
      </main>
    </PermissionGate>
  );
};
