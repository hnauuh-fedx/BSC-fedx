import React, { Suspense, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BarChart3Icon,
  DownloadIcon,
  FileSpreadsheetIcon,
} from 'lucide-react';
import { Badge } from '../../../components/ui/badge';
import { Button } from '../../../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card';
import { Field, FieldGroup, FieldLabel, FieldTitle } from '../../../components/ui/field';
import { Skeleton } from '../../../components/ui/skeleton';
import { Spinner } from '../../../components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../../../components/ui/tabs';
import { ToggleGroup, ToggleGroupItem } from '../../../components/ui/toggle-group';
import { useAuth } from '../../auth/hooks/use-auth';
import { EmptyState, ErrorState, LoadingState, PageHeader, Pagination } from '../../organization/management-ui';
import { BscReportFilters, FilterSelect, ReportFilterValues } from '../components/bsc-report-filters';
import { BscReportMetrics } from '../components/bsc-report-metrics';
import { BscReportTable } from '../components/bsc-report-table';
import { reportsApi } from '../reports-api';
import { downloadReportExcel } from '../report-download';
import { ReportOptions, ReportRow, ReportSummary } from '../reports.types';
import { ReportPeriodFields } from '../components/report-period-fields';
import { reportScopeHeading, readReportPeriod, reportPeriodParams, writeReportPeriod, type ReportPeriod } from '../report-period';

const PAGE_SIZE = 20;
const ALL = 'ALL';
type ViewScope = 'PERSONAL' | 'MANAGEMENT';
type ReportTab = 'overview' | 'list';
type ReportViewState = ReportFilterValues & {
  tab: ReportTab;
  period: ReportPeriod;
  page: number;
};
type ReportViewAction =
  | { type: 'set-filter'; key: keyof ReportFilterValues; value: string }
  | { type: 'set-period'; value: ReportPeriod; showList?: boolean }
  | { type: 'set-tab'; value: ReportTab }
  | { type: 'set-page'; value: number }
  | { type: 'reset-management' }
  | { type: 'reset-filters' };

const initialReportViewState = (urlState: URLSearchParams): ReportViewState => ({
  tab: urlState.get('view') === 'list' ? 'list' : 'overview',
  period: readReportPeriod(urlState),
  departmentId: urlState.get('departmentId') ?? ALL,
  workGroupId: urlState.get('workGroupId') ?? ALL,
  employeeId: urlState.get('employeeId') ?? ALL,
  planStatus: urlState.get('planStatus') ?? ALL,
  evaluationStatus: urlState.get('evaluationStatus') ?? ALL,
  finalGrade: urlState.get('finalGrade') ?? ALL,
  search: urlState.get('search') ?? '',
  sortBy: urlState.get('sortBy') ?? 'created_at',
  sortOrder: urlState.get('sortOrder') ?? 'desc',
  page: Number(urlState.get('page')) || 1,
});

const reportViewReducer = (state: ReportViewState, action: ReportViewAction): ReportViewState => {
  if (action.type === 'set-filter') {
    const next = { ...state, [action.key]: action.value, page: 1 };
    if (action.key === 'departmentId') next.workGroupId = ALL;
    if (action.key === 'departmentId' || action.key === 'workGroupId') next.employeeId = ALL;
    return next;
  }
  if (action.type === 'set-period') {
    return { ...state, period: action.value, page: 1, tab: action.showList ? 'list' : state.tab };
  }
  if (action.type === 'set-tab') return { ...state, tab: action.value };
  if (action.type === 'set-page') return { ...state, page: action.value };
  if (action.type === 'reset-management') {
    return { ...state, period: state.period.mode === 'cycle' ? state.period : { mode: 'cycle', cycleId: '' },
      departmentId: ALL, workGroupId: ALL, employeeId: ALL, search: '', page: 1 };
  }
  return {
    ...state,
    period: { mode: 'cycle', cycleId: '' },
    departmentId: ALL,
    workGroupId: ALL,
    employeeId: ALL,
    planStatus: ALL,
    evaluationStatus: ALL,
    finalGrade: ALL,
    search: '',
    sortBy: 'created_at',
    sortOrder: 'desc',
    page: 1,
  };
};

const optionsWithAll = (values: Array<{ id: string; name: string }>, allLabel: string) => [
  { value: ALL, label: allLabel },
  ...values.map(value => ({ value: value.id, label: value.name })),
];

const LazyBscReportCharts = React.lazy(() => import('../components/bsc-report-charts').then(module => ({
  default: module.BscReportCharts,
})));
const LazyEmployeeResultsCharts = React.lazy(() => import('../components/employee-results-charts').then(module => ({
  default: module.EmployeeResultsCharts,
})));

const ChartLoadingState: React.FC = () => (
  <Card>
    <CardHeader>
      <CardTitle>Đang dựng biểu đồ</CardTitle>
      <CardDescription>Dữ liệu báo cáo đã sẵn sàng.</CardDescription>
    </CardHeader>
    <CardContent><Skeleton className="h-[300px] w-full"/></CardContent>
  </Card>
);

const ReportScopeCard: React.FC<{
  options: ReportOptions | null;
  scope: ViewScope | null;
  isManagement: boolean;
  userName: string;
  period: ReportPeriod;
  defaultCycleId: string;
  onScopeChange: (value: string) => void;
  onPeriodChange: (value: ReportPeriod) => void;
}> = ({
  options,
  scope,
  isManagement,
  userName,
  period,
  defaultCycleId,
  onScopeChange,
  onPeriodChange,
}) => (
  <Card>
    <CardHeader>
      <CardTitle>Phạm vi và thời gian báo cáo</CardTitle>
      <CardDescription>Phạm vi được backend giới hạn theo permission và assignment đang có hiệu lực.</CardDescription>
    </CardHeader>
    <CardContent>
      <FieldGroup className="grid items-end gap-4 md:grid-cols-3 xl:grid-cols-5">
        {options?.capabilities.canViewPersonal && options.capabilities.canViewManagement && scope && (
          <Field className="md:col-span-2">
            <FieldTitle id="report-scope-label">Phạm vi báo cáo</FieldTitle>
            <ToggleGroup
              type="single"
              value={scope}
              onValueChange={value => { if (value) onScopeChange(value); }}
              variant="outline"
              spacing={0}
              aria-labelledby="report-scope-label"
            >
              <ToggleGroupItem value="MANAGEMENT">Đơn vị phụ trách</ToggleGroupItem>
              <ToggleGroupItem value="PERSONAL">Cá nhân</ToggleGroupItem>
            </ToggleGroup>
          </Field>
        )}
        {isManagement ? <ReportPeriodFields id="report-period" cycles={options?.cycles ?? []}
          defaultCycleId={defaultCycleId} value={period} onChange={onPeriodChange} allowAll/> : <FilterSelect
          id="report-cycle"
          label="Kỳ BSC"
          value={period.mode === 'cycle' ? period.cycleId || ALL : ALL}
          onChange={cycleId => onPeriodChange({ mode: 'cycle', cycleId })}
          options={optionsWithAll(options?.cycles ?? [], 'Tất cả kỳ')}
        />}
        <Field>
          <FieldLabel>Phạm vi dữ liệu hiện tại</FieldLabel>
          <div className="flex h-9 items-center">
            <Badge variant="outline">{isManagement ? 'Đơn vị được phân công' : userName}</Badge>
          </div>
        </Field>
      </FieldGroup>
    </CardContent>
  </Card>
);

export const BscReportPage: React.FC = () => {
  const { user } = useAuth();
  const [urlState, setUrlState] = useSearchParams();
  const requestId = useRef(0);
  const scopeOptionsRequestId = useRef(0);
  const [requestedScope] = useState(() => urlState.get('viewScope'));
  const [options, setOptions] = useState<ReportOptions | null>(null);
  const [defaultCycleId, setDefaultCycleId] = useState('');
  const [scope, setScope] = useState<ViewScope | null>(null);
  const [summary, setSummary] = useState<ReportSummary | null>(null);
  const [items, setItems] = useState<ReportRow[]>([]);
  const [viewState, dispatchView] = useReducer(reportViewReducer, urlState, initialReportViewState);
  const {
    tab,
    period,
    departmentId,
    workGroupId,
    employeeId,
    planStatus,
    evaluationStatus,
    finalGrade,
    search,
    sortBy,
    sortOrder,
    page,
  } = viewState;
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [optionsReload, setOptionsReload] = useState(0);
  const [scopeOptionsReload, setScopeOptionsReload] = useState(0);
  const [reload, setReload] = useState(0);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timeout);
  }, [search]);

  useEffect(() => {
    setLoadingOptions(true);
    setError('');
    reportsApi.options()
      .then(result => {
        setOptions(result);
        const requested = requestedScope;
        const requestedAllowed = requested === 'PERSONAL'
          ? result.capabilities.canViewPersonal
          : requested === 'MANAGEMENT' && result.capabilities.canViewManagement;
        setScope(requestedAllowed ? requested as ViewScope : result.capabilities.defaultScope);
      })
      .catch(cause => setError(cause instanceof Error ? cause.message : 'Không thể tải cấu hình báo cáo.'))
      .finally(() => setLoadingOptions(false));
  }, [optionsReload, requestedScope]);

  const reportPeriod: ReportPeriod = useMemo(() => {
    if (scope !== 'MANAGEMENT') return period.mode === 'cycle' ? period : { mode: 'cycle', cycleId: '' };
    return period.mode === 'cycle' && !period.cycleId
      ? { mode: 'cycle', cycleId: defaultCycleId } : period;
  }, [scope, period, defaultCycleId]);
  const reportReady = scope !== 'MANAGEMENT' || reportPeriod.mode !== 'cycle' || Boolean(reportPeriod.cycleId);
  const timeFilters = useMemo(() => reportPeriodParams(reportPeriod), [reportPeriod]);
  const employeeOptions = useMemo(() => scope === 'MANAGEMENT' ? {
    viewScope: scope, ...timeFilters,
    departmentId: departmentId === ALL ? undefined : departmentId,
    workGroupId: workGroupId === ALL ? undefined : workGroupId,
  } : { viewScope: scope ?? undefined }, [scope, timeFilters, departmentId, workGroupId]);

  useEffect(() => {
    if (!scope) return;
    const currentRequest = ++scopeOptionsRequestId.current;
    setError('');
    reportsApi.options(employeeOptions)
      .then(result => {
        if (currentRequest !== scopeOptionsRequestId.current) return;
        setOptions(result);
        if (scope === 'MANAGEMENT') {
          setDefaultCycleId(result.currentCycleId ?? result.cycles.find(cycle => cycle.status === 'OPEN')?.id
            ?? result.cycles[0]?.id ?? ALL);
        }
      })
      .catch(cause => {
        if (currentRequest === scopeOptionsRequestId.current) {
          setError(cause instanceof Error ? cause.message : 'Không thể tải bộ lọc theo phạm vi báo cáo.');
        }
      });
  }, [scope, scopeOptionsReload, employeeOptions]);

  const filters = useMemo(() => ({
    viewScope: scope ?? undefined,
    ...timeFilters,
    departmentId: scope === 'MANAGEMENT' && departmentId !== ALL ? departmentId : '',
    workGroupId: scope === 'MANAGEMENT' && workGroupId !== ALL ? workGroupId : undefined,
    employeeId: scope === 'MANAGEMENT' && employeeId !== ALL ? employeeId : '',
    planStatus: planStatus === ALL ? '' : planStatus,
    evaluationStatus: evaluationStatus === ALL ? '' : evaluationStatus,
    finalGrade: finalGrade === ALL ? '' : finalGrade,
    search: scope === 'MANAGEMENT' ? debouncedSearch : '',
  }), [scope, timeFilters, departmentId, workGroupId, employeeId, planStatus, evaluationStatus, finalGrade, debouncedSearch]);

  useEffect(() => {
    if (!scope || !reportReady) return;
    const currentRequest = ++requestId.current;
    setLoading(true);
    setError('');
    setSummary(null);
    setItems([]);
    Promise.all([
      reportsApi.summary(filters),
      reportsApi.list({ ...filters, sortBy, sortOrder, page, limit: PAGE_SIZE }),
    ])
      .then(([nextSummary, nextPage]) => {
        if (currentRequest !== requestId.current) return;
        setSummary(nextSummary);
        setItems(nextPage.items);
      })
      .catch(cause => {
        if (currentRequest === requestId.current) {
          setError(cause instanceof Error ? cause.message : 'Không thể tải báo cáo BSC.');
        }
      })
      .finally(() => {
        if (currentRequest === requestId.current) setLoading(false);
      });
  }, [filters, sortBy, sortOrder, page, reload, scope, reportReady]);

  useEffect(() => {
    if (!scope || !reportReady) return;
    const next = new URLSearchParams();
    next.set('view', tab);
    next.set('viewScope', scope);
    writeReportPeriod(next, reportPeriod);
    if (scope === 'MANAGEMENT' && departmentId !== ALL) next.set('departmentId', departmentId);
    if (scope === 'MANAGEMENT' && workGroupId !== ALL) next.set('workGroupId', workGroupId);
    if (scope === 'MANAGEMENT' && employeeId !== ALL) next.set('employeeId', employeeId);
    if (planStatus !== ALL) next.set('planStatus', planStatus);
    if (evaluationStatus !== ALL) next.set('evaluationStatus', evaluationStatus);
    if (finalGrade !== ALL) next.set('finalGrade', finalGrade);
    if (scope === 'MANAGEMENT' && search) next.set('search', search);
    if (sortBy !== 'created_at') next.set('sortBy', sortBy);
    if (sortOrder !== 'desc') next.set('sortOrder', sortOrder);
    if (page > 1) next.set('page', String(page));
    setUrlState(next, { replace: true });
  }, [scope, tab, reportReady, reportPeriod, departmentId, workGroupId, employeeId, planStatus, evaluationStatus, finalGrade, search, sortBy, sortOrder, page, setUrlState]);

  const changeScope = (value: string) => {
    setScope(value as ViewScope);
    dispatchView({ type: 'reset-management' });
  };

  const resetFilters = () => dispatchView({ type: 'reset-filters' });

  const updateListFilter = (key: keyof ReportFilterValues, value: string) => {
    dispatchView({ type: 'set-filter', key, value });
  };

  const exportExcel = async () => {
    setExporting(true);
    setError('');
    try {
      await downloadReportExcel({ ...filters, sortBy, sortOrder });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không thể xuất Excel.');
    } finally {
      setExporting(false);
    }
  };

  const activeFilterCount = [
    reportPeriod.mode !== 'cycle' || (reportPeriod.cycleId && reportPeriod.cycleId !== ALL) ? 'TIME' : ALL,
    scope === 'MANAGEMENT' ? departmentId : ALL,
    scope === 'MANAGEMENT' ? workGroupId : ALL,
    scope === 'MANAGEMENT' ? employeeId : ALL,
    planStatus,
    evaluationStatus,
    finalGrade,
  ].filter(value => value !== ALL).length + (scope === 'MANAGEMENT' && search ? 1 : 0);

  const isManagement = scope === 'MANAGEMENT';
  const selectTrendMonth = (month: number) => {
    if (reportPeriod.mode !== 'cycle') {
      dispatchView({ type: 'set-period', value: { ...reportPeriod, month }, showList: true });
    }
  };
  const reportFilters = <BscReportFilters
    options={options}
    isManagement={isManagement}
    values={{ departmentId, workGroupId, employeeId, search, planStatus, evaluationStatus, finalGrade, sortBy, sortOrder }}
    activeFilterCount={activeFilterCount}
    onChange={updateListFilter}
    onReset={resetFilters}
  />;
  const title = scope === 'PERSONAL' ? 'Báo cáo BSC cá nhân' : 'Báo cáo BSC đơn vị';
  const description = scope === 'PERSONAL'
    ? 'Theo dõi tiến độ, kết quả và xếp loại BSC của bạn qua các kỳ.'
    : 'Tổng hợp tiến độ và kết quả BSC · ' + reportScopeHeading(reportPeriod, options, filters);

  if (loadingOptions) return <main><LoadingState message="Đang chuẩn bị báo cáo…"/></main>;
  if (!options && error) {
    return <main><ErrorState error={error} onRetry={() => setOptionsReload(value => value + 1)}/></main>;
  }

  return (
    <main className="mx-auto flex w-full max-w-[1280px] flex-col gap-6">
      <PageHeader
        title={title}
        description={description}
        action={scope && (scope === 'PERSONAL'
          ? options?.capabilities.canExportPersonal
          : options?.capabilities.canExportManagement) && (
          <Button disabled={exporting || loading || !reportReady || search.trim() !== debouncedSearch.trim()} aria-busy={exporting} onClick={() => void exportExcel()}>
            {exporting ? <Spinner data-icon="inline-start"/> : <DownloadIcon data-icon="inline-start"/>}
            {exporting ? 'Đang xuất…' : 'Xuất Excel'}
          </Button>
        )}
      />

      {error && (
        <ErrorState
          error={error}
          onRetry={() => {
            if (!options) {
              setOptionsReload(value => value + 1);
              return;
            }
            setScopeOptionsReload(value => value + 1);
            setReload(value => value + 1);
          }}
        />
      )}

      <ReportScopeCard
        options={options}
        scope={scope}
        isManagement={isManagement}
        userName={user?.fullName ?? 'Cá nhân'}
        period={reportPeriod}
        defaultCycleId={defaultCycleId}
        onScopeChange={changeScope}
        onPeriodChange={value => dispatchView({ type: 'set-period', value })}
      />

      {isManagement && reportFilters}

      <Tabs value={tab} onValueChange={value => dispatchView({ type: 'set-tab', value: value as ReportTab })}>
        <TabsList variant="line" aria-label="Chế độ xem báo cáo">
          <TabsTrigger value="overview"><BarChart3Icon data-icon="inline-start"/>Tổng quan</TabsTrigger>
          <TabsTrigger value="list"><FileSpreadsheetIcon data-icon="inline-start"/>Danh sách BSC</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="flex flex-col gap-6 pt-3">
          {loading && !summary ? <LoadingState/> : summary && <BscReportMetrics summary={summary} isManagement={isManagement}/>}
          {isManagement && reportReady && tab === 'overview' && <Suspense fallback={<ChartLoadingState/>}>
            <LazyEmployeeResultsCharts filters={filters} gradeOptions={options?.grades ?? []}/>
          </Suspense>}
          {summary && <Suspense fallback={<ChartLoadingState/>}>
            <LazyBscReportCharts summary={summary} isManagement={isManagement}
              onMonthSelect={reportPeriod.mode === 'cycle' ? undefined : selectTrendMonth}/>
          </Suspense>}
        </TabsContent>

        <TabsContent value="list" className="flex flex-col gap-5 pt-3">
          {!isManagement && reportFilters}

          <div className="flex items-center justify-between gap-4" role="status">
            <Badge variant="secondary">
              {activeFilterCount > 0 ? `${activeFilterCount} bộ lọc đang áp dụng` : 'Toàn bộ dữ liệu trong phạm vi'}
            </Badge>
            <p className="text-sm text-muted-foreground">{summary?.totalBsc ?? 0} BSC phù hợp</p>
          </div>

          {loading ? <LoadingState/> : items.length === 0 ? (
            <EmptyState message="Không có dữ liệu BSC phù hợp."/>
          ) : (
            <BscReportTable items={items} isManagement={isManagement}/>
          )}
          <Pagination
            page={page}
            total={summary?.totalBsc ?? 0}
            limit={PAGE_SIZE}
            onChange={value => dispatchView({ type: 'set-page', value })}
          />
        </TabsContent>
      </Tabs>
    </main>
  );
};
