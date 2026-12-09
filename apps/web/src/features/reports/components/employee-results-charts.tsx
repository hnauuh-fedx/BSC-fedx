import { useEffect, useMemo, useState } from 'react';
import { XIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { CartesianGrid, LabelList, Line, LineChart, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ChartContainer, ChartTooltip, type ChartConfig } from '@/components/ui/chart';
import { cn } from '@/lib/utils';
import { EmptyState, ErrorState, LoadingState } from '../../organization/management-ui';
import { formatReportScore } from '../report-format';
import { reportsApi } from '../reports-api';
import type { EmployeeReportResult, ReportOptions } from '../reports.types';

type Filters = Parameters<typeof reportsApi.employeeResults>[0];
type Response = { filters: Filters; attempt: number } & (
  { rows: EmployeeReportResult[] } | { error: string }
);
type Metric = 'score' | 'grade';
type Period = {
  id: string;
  code?: string;
  label: string;
  title: string;
  monthIndex: number;
  startDate: string;
  monthly: boolean;
  results: Map<string, EmployeeReportResult>;
};
type Employee = { id: string; name: string; code: string; color: string; dash?: string };

const seriesColors = [1, 3, 2, 4, 5].map(index => `var(--chart-${index})`);
const seriesDashes = [undefined, '6 3', '2 3', '9 3 2 3'];

function makeTimeline(rows: EmployeeReportResult[]) {
  const employees = new Map<string, { id: string; name: string; code: string }>();
  const periods = new Map<string, Period>();
  for (const row of rows) {
    employees.set(row.employeeId, { id: row.employeeId, name: row.employeeName, code: row.employeeCode });
    let period = periods.get(row.cycleId);
    if (!period) {
      const month = row.cycleMonth ?? new Date(row.cycleStartDate).getUTCMonth() + 1;
      const yearText = String(row.cycleYear);
      const title = row.cycleName.includes(yearText) ? row.cycleName : `${row.cycleName}/${yearText}`;
      period = {
        id: row.cycleId,
        code: row.cycleCode,
        label: row.cycleMonth === null ? title : `T${month}/${yearText}`,
        title,
        monthIndex: row.cycleYear * 12 + month - 1,
        startDate: row.cycleStartDate,
        monthly: row.cycleMonth !== null,
        results: new Map(),
      };
      periods.set(period.id, period);
    }
    period.results.set(row.employeeId, row);
  }

  const sortedPeriods = [...periods.values()].sort((a, b) =>
    a.monthIndex - b.monthIndex || a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id));
  const labelCounts = new Map<string, number>();
  for (const { label } of sortedPeriods) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  const timeline: Period[] = [];
  for (const period of sortedPeriods) {
    const previous = timeline[timeline.length - 1];
    if (previous?.monthly && period.monthly) {
      for (let index = previous.monthIndex + 1; index < period.monthIndex; index++) {
        const month = index % 12 + 1;
        const year = Math.floor(index / 12);
        timeline.push({
          id: `month-${index}`, label: `T${month}/${year}`, title: `Tháng ${month}/${year}`,
          monthIndex: index, startDate: '', monthly: true, results: new Map(),
        });
      }
    }
    timeline.push((labelCounts.get(period.label) ?? 0) > 1 ? {
      ...period, label: `${period.label} · ${period.code}`, title: `${period.title} · ${period.code}`,
    } : period);
  }

  const series = [...employees.values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'vi') || a.code.localeCompare(b.code))
    .map((employee, index) => ({
      ...employee, color: seriesColors[index % seriesColors.length],
      dash: seriesDashes[index % seriesDashes.length],
    }));
  return { timeline, series };
}

function PeriodTooltip({ period, employees, onClose }: { period?: Period; employees: Employee[]; onClose?: () => void }) {
  if (!period) return null;
  const entries = employees.flatMap(employee => {
    const row = period.results.get(employee.id);
    return row ? [{ employee, row }] : [];
  });
  return <div role="status" aria-live="polite" onClick={event => event.stopPropagation()}
    className="flex min-w-52 max-w-[min(20rem,85vw)] flex-col gap-2 rounded-lg border bg-background p-3 shadow-md">
    <div className="flex items-center justify-between gap-2">
      <p className="font-medium">{period.title}</p>
      {onClose && <Button type="button" variant="ghost" size="icon-xs" aria-label="Đóng chi tiết kỳ" onClick={onClose}>
        <XIcon/>
      </Button>}
    </div>
    {entries.length === 0 ? <p className="text-muted-foreground">Không có BSC phù hợp trong kỳ này.</p> : (
      <ul className="flex max-h-48 flex-col gap-2 overflow-y-auto">
        {entries.map(({ employee, row }) => <li key={row.id} className="flex items-start gap-2">
          <span aria-hidden="true" className="mt-1 size-2 shrink-0 rounded-full" style={{ backgroundColor: employee.color }}/>
          <div className="flex flex-col gap-0.5">
            {onClose ? (
              <Link to={`/employee-bsc/${row.id}`} className="font-medium hover:underline"
                aria-label={`Xem BSC của ${employee.name} · ${employee.code} · ${period.title}`}>
                {employee.name} · {employee.code}
              </Link>
            ) : <span className="font-medium">{employee.name} · {employee.code}</span>}
            <span className="text-muted-foreground">
              {row.officialScore === null ? 'Chưa có điểm' : `Điểm ${formatReportScore(row.officialScore)}`}
              {' · '}{row.officialGrade === null ? 'Chưa xếp loại' : `Xếp loại ${row.officialGrade}`}
            </span>
          </div>
        </li>)}
      </ul>
    )}
  </div>;
}

const chartLabels = {
  score: {
    title: 'Điểm BSC theo nhân viên',
    description: 'Điểm chính thức qua từng kỳ. Đường biểu đồ ngắt ở kỳ thiếu kết quả.',
    empty: 'Chưa có điểm đã duyệt trong phạm vi đang xem.',
  },
  grade: {
    title: 'Xếp loại BSC theo nhân viên',
    description: 'Xếp loại chính thức qua từng kỳ. Xem tên, điểm và xếp loại tại mỗi kỳ.',
    empty: 'Chưa có xếp loại đã duyệt trong phạm vi đang xem.',
  },
};

function EmployeeTrendChart({ metric, timeline, employees, gradeScale }: {
  metric: Metric;
  timeline: Period[];
  employees: Employee[];
  gradeScale: string[];
}) {
  const [tooltipPinned, setTooltipPinned] = useState(false);
  const { title, description, empty } = chartLabels[metric];
  const titleId = `employee-${metric}-chart-title`;
  const singleEmployee = employees.length === 1;
  const periodById = new Map(timeline.map(period => [period.id, period]));
  const chartWidth = timeline.reduce((width, period) => width + Math.max(65, period.label.length * 7 + 16), 76);
  const metricValue = (period: Period, employeeId: string) => {
    const row = period.results.get(employeeId);
    if (metric === 'score') return row?.officialScore == null ? null : Number(row.officialScore);
    const rank = row?.officialGrade == null ? -1 : gradeScale.indexOf(row.officialGrade);
    return rank === -1 ? null : rank;
  };
  const formatValue = (value: unknown) => typeof value !== 'number' ? ''
    : metric === 'score' ? formatReportScore(value) : gradeScale[value] ?? '';
  const hasPoints = timeline.some(period => employees.some(employee => metricValue(period, employee.id) !== null));
  const config: ChartConfig = Object.fromEntries(employees.map(employee => [
    `employee-${employee.id}`, { label: employee.name, color: employee.color },
  ]));

  return <section aria-labelledby={titleId}>
    <Card>
      <CardHeader>
        <CardTitle><h2 id={titleId}>{title}</h2></CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="min-w-0">
        {!hasPoints ? <EmptyState message={timeline.length === 0 ? 'Không có hồ sơ BSC phù hợp.' : empty}/> : (
          <div className="overflow-x-auto">
            <ChartContainer config={config} className="h-[290px] w-full sm:h-[320px]"
              style={{ minWidth: timeline.length > 1 ? chartWidth : undefined }}>
              <LineChart accessibilityLayer title={title} data={timeline} margin={{ top: 24, right: 30, bottom: 8, left: 4 }}
                onClick={() => setTooltipPinned(true)}>
                <CartesianGrid vertical={false}/>
                <XAxis dataKey="id" interval={0} tickLine={false} axisLine={false} tickMargin={9}
                  padding={{ left: 24, right: 24 }} tickFormatter={id => periodById.get(id)?.label ?? ''}/>
                <YAxis type="number" tickLine={false} axisLine={false} width={44}
                  domain={metric === 'score' ? ['auto', 'auto'] : [0, gradeScale.length - 1]}
                  ticks={metric === 'grade' ? gradeScale.map((_, index) => index) : undefined}
                  tickFormatter={metric === 'grade' ? formatValue : undefined}/>
                <ChartTooltip filterNull={false} isAnimationActive={false} trigger={tooltipPinned ? 'click' : 'hover'}
                  wrapperStyle={{ pointerEvents: tooltipPinned ? 'auto' : 'none' }}
                  content={({ active, label }) => active
                    ? <PeriodTooltip period={periodById.get(String(label))} employees={employees}
                        onClose={tooltipPinned ? () => setTooltipPinned(false) : undefined}/>
                    : null}/>
                {employees.map(employee => {
                  const color = `var(--color-employee-${employee.id})`;
                  const valueAtPeriod = (period: Period) => metricValue(period, employee.id);
                  return <Line key={employee.id} name={employee.name} dataKey={valueAtPeriod} type="linear" stroke={color}
                    strokeDasharray={employee.dash} strokeWidth={singleEmployee ? 2.75 : 2}
                    dot={{ r: singleEmployee ? 4 : 3, fill: color }} activeDot={{ r: 5 }}
                    connectNulls={false} isAnimationActive={false}>
                    {singleEmployee && <LabelList dataKey={valueAtPeriod} position="top" offset={9}
                      className="fill-foreground" formatter={formatValue}/>}
                  </Line>;
                })}
              </LineChart>
            </ChartContainer>
          </div>
        )}
      </CardContent>
    </Card>
  </section>;
}

function EmployeeTrends({ rows, gradeOptions }: { rows: EmployeeReportResult[]; gradeOptions: ReportOptions['grades'] }) {
  const { timeline, series } = useMemo(() => makeTimeline(rows), [rows]);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const displayed = focusedId === null ? series : series.filter(employee => employee.id === focusedId);
  const recordedGrades = new Set(rows.map(row => row.officialGrade));
  const gradeScale = gradeOptions.filter(grade => grade.assignable || recordedGrades.has(grade.value))
    .map(grade => grade.value);

  return <div className="flex min-w-0 flex-col gap-5">
    {series.length > 0 && <Card>
      <CardHeader>
        <CardTitle><h2>Nhân viên trên biểu đồ</h2></CardTitle>
        {series.length > 1 && <CardDescription>Chọn tên để xem riêng một nhân viên trên cả hai biểu đồ.</CardDescription>}
      </CardHeader>
      <CardContent className="flex max-h-40 flex-wrap items-center gap-2 overflow-y-auto">
        {series.length > 1 && <Button type="button" size="sm" variant={focusedId === null ? 'secondary' : 'outline'}
          aria-pressed={focusedId === null} onClick={() => setFocusedId(null)}>
          Tất cả nhân viên
        </Button>}
        {series.map(employee => {
          const label = <>
            <span aria-hidden="true" className="w-4 shrink-0 border-t-2"
              style={{ borderColor: employee.color, borderTopStyle: employee.dash ? 'dashed' : 'solid' }}/>
            <span>{employee.name} · {employee.code}</span>
          </>;
          return series.length === 1
            ? <div key={employee.id} className="flex items-center gap-2 text-sm">{label}</div>
            : <Button key={employee.id} type="button" size="sm"
                variant={focusedId === employee.id ? 'secondary' : 'outline'}
                className={cn('h-auto min-h-8 whitespace-normal', focusedId !== null && focusedId !== employee.id && 'text-muted-foreground')}
                aria-pressed={focusedId === employee.id} onClick={() => setFocusedId(employee.id)}>
                {label}
              </Button>;
        })}
      </CardContent>
    </Card>}
    <EmployeeTrendChart metric="score" timeline={timeline} employees={displayed} gradeScale={gradeScale}/>
    <EmployeeTrendChart metric="grade" timeline={timeline} employees={displayed} gradeScale={gradeScale}/>
  </div>;
}

export function EmployeeResultsCharts({ filters, gradeOptions }: { filters: Filters; gradeOptions: ReportOptions['grades'] }) {
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<Response | null>(null);

  useEffect(() => {
    let active = true;
    reportsApi.employeeResults(filters)
      .then(rows => { if (active) setResponse({ filters, attempt, rows }); })
      .catch(cause => {
        if (active) setResponse({ filters, attempt, error: cause instanceof Error ? cause.message : 'Không thể tải kết quả theo nhân viên.' });
      });
    return () => { active = false; };
  }, [filters, attempt]);

  if (response?.filters !== filters || response.attempt !== attempt) {
    return <LoadingState message="Đang tải kết quả theo nhân viên…"/>;
  }
  if ('error' in response) return <ErrorState error={response.error} onRetry={() => setAttempt(value => value + 1)}/>;
  return <EmployeeTrends rows={response.rows} gradeOptions={gradeOptions}/>;
}
