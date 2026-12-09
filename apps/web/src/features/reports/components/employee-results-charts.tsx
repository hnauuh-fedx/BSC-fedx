import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Rectangle, ReferenceLine, Text, XAxis, YAxis, type BarShapeProps } from 'recharts';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ChartContainer, type ChartConfig } from '@/components/ui/chart';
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
  disambiguator?: string;
  monthIndex: number;
  startDate: string;
  monthly: boolean;
};
type EmployeeGroup = {
  id: string;
  name: string;
  code: string;
  results: Map<string, EmployeeReportResult>;
};

const periodColors = [1, 3, 2, 4].map(index => `var(--chart-${index})`);

function groupEmployeeResults(rows: EmployeeReportResult[]) {
  const employees = new Map<string, EmployeeGroup>();
  const periods = new Map<string, Period>();
  for (const row of rows) {
    let employee = employees.get(row.employeeId);
    if (!employee) {
      employee = { id: row.employeeId, name: row.employeeName, code: row.employeeCode, results: new Map() };
      employees.set(employee.id, employee);
    }
    employee.results.set(row.cycleId, row);
    if (!periods.has(row.cycleId)) {
      const month = row.cycleMonth ?? new Date(row.cycleStartDate).getUTCMonth() + 1;
      const yearText = String(row.cycleYear);
      const title = row.cycleName.includes(yearText) ? row.cycleName : `${row.cycleName}/${yearText}`;
      periods.set(row.cycleId, {
        id: row.cycleId,
        code: row.cycleCode,
        label: row.cycleMonth === null ? title : `T${month}/${yearText}`,
        monthIndex: row.cycleYear * 12 + month - 1,
        startDate: row.cycleStartDate,
        monthly: row.cycleMonth !== null,
      });
    }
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
        timeline.push({
          id: `month-${index}`, label: `T${index % 12 + 1}/${Math.floor(index / 12)}`,
          monthIndex: index, startDate: '', monthly: true,
        });
      }
    }
    timeline.push((labelCounts.get(period.label) ?? 0) > 1
      ? { ...period, disambiguator: period.code }
      : period);
  }

  return {
    periods: timeline,
    employees: [...employees.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi') || a.code.localeCompare(b.code)),
  };
}

function ResultColumn({ x, y, width, height, fill, period, valueLabel, row }: Pick<BarShapeProps, 'x' | 'y' | 'width' | 'height' | 'fill'> & {
  period: Period;
  valueLabel: string;
  row: EmployeeReportResult;
}) {
  const center = x + width / 2;
  const top = Math.min(y, y + height);
  const periodLabel = period.disambiguator ? `${period.label} · ${period.disambiguator}` : period.label;
  return <Link to={`/employee-bsc/${row.id}`} className="group/column"
    aria-label={`Xem BSC của ${row.employeeName} · ${row.employeeCode} · ${periodLabel} · ${valueLabel}`}>
    <Rectangle x={x} y={y} width={width} height={height} fill={fill} radius={3}
      className="group-hover/column:stroke-foreground group-focus-visible/column:stroke-foreground"/>
    <text x={center} y={top - (period.disambiguator ? 35 : 21)} textAnchor="middle"
      className="fill-muted-foreground text-[11px]">{period.label}</text>
    {period.disambiguator && <text x={center} y={top - 21} textAnchor="middle"
      className="fill-muted-foreground text-[11px]">{period.disambiguator}</text>}
    <text x={center} y={top - 6} textAnchor="middle" className="fill-foreground text-xs font-semibold tabular-nums">{valueLabel}</text>
  </Link>;
}

const chartLabels = {
  score: {
    title: 'Điểm BSC theo nhân viên',
    description: 'Điểm chính thức theo tháng. Các kỳ thiếu kết quả để trống.',
    empty: 'Chưa có điểm đã duyệt trong phạm vi đang xem.',
  },
  grade: {
    title: 'Xếp loại BSC theo nhân viên',
    description: 'Xếp loại chính thức theo tháng. Các kỳ thiếu kết quả để trống.',
    empty: 'Chưa có xếp loại đã duyệt trong phạm vi đang xem.',
  },
};

function EmployeeColumnChart({ metric, periods, periodWidth, employees, employeeLabels, gradeScale }: {
  metric: Metric;
  periods: Period[];
  periodWidth: number;
  employees: EmployeeGroup[];
  employeeLabels: Map<string, string>;
  gradeScale: string[];
}) {
  const { title, description, empty } = chartLabels[metric];
  const titleId = `employee-${metric}-chart-title`;
  const gradeRanks = new Map(gradeScale.map((grade, index) => [grade, index + 1]));
  const metricValue = (row: EmployeeReportResult | undefined) => {
    if (metric === 'score') return row?.officialScore == null ? null : Number(row.officialScore);
    return row?.officialGrade == null ? null : gradeRanks.get(row.officialGrade) ?? null;
  };
  const hasResults = employees.some(employee => [...employee.results.values()].some(row => metricValue(row) !== null));
  const showZero = metric === 'score' && employees.some(employee =>
    [...employee.results.values()].some(row => row.officialScore !== null && Number(row.officialScore) < 0));
  const barWidth = 42;
  const groupWidth = Math.max(152, periods.length * periodWidth + 24);
  const chartWidth = employees.length * groupWidth + 60;
  const nameWidth = 136;
  const clusterWidth = (periods.length - 1) * periodWidth + barWidth;
  const nameOffset = Math.max(0, (clusterWidth - nameWidth) / 2);
  const axisHeight = employees.reduce((height, employee) => {
    const label = employeeLabels.get(employee.id) ?? employee.name;
    return Math.max(height, Math.ceil(label.length * 8 / nameWidth) * 16 + 24);
  }, 56);
  const config: ChartConfig = Object.fromEntries(periods.map((period, index) => [
    `period-${index}`, { label: period.label, color: periodColors[index % periodColors.length] },
  ]));

  return <section aria-labelledby={titleId} className="min-w-0">
    <Card>
      <CardHeader>
        <CardTitle><h2 id={titleId}>{title}</h2></CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="min-w-0">
        {!hasResults ? <EmptyState message={employees.length === 0 ? 'Không có hồ sơ BSC phù hợp.' : empty}/> : (
          <div className="overflow-x-auto">
            <ChartContainer config={config} className="w-full" style={{ minWidth: chartWidth, height: 300 + axisHeight }}>
              <BarChart accessibilityLayer title={title} data={employees} barGap={periodWidth - barWidth}
                margin={{ top: 44, right: 10, bottom: 4, left: 4 }}>
                <CartesianGrid vertical={false}/>
                <XAxis dataKey="id" interval={0} height={axisHeight} tickLine={false} axisLine={false} tickMargin={10}
                  tick={({ x, y, payload }) => {
                    const label = employeeLabels.get(payload.value) ?? '';
                    return <Text x={Number(x) - nameOffset} y={y} width={nameWidth}
                      breakAll={label.split(' ').some(word => word.length * 8 > nameWidth)}
                      textAnchor="middle" verticalAnchor="start" className="fill-foreground text-xs font-medium">
                      {label}
                    </Text>;
                  }}/>
                <YAxis type="number" tickLine={false} axisLine={false} width={46}
                  domain={metric === 'score'
                    ? [(minimum: number) => Math.min(0, minimum), (maximum: number) => Math.max(1, maximum)]
                    : [0, gradeScale.length]}
                  ticks={metric === 'grade' ? gradeScale.map((_, index) => index + 1) : undefined}
                  tickFormatter={metric === 'grade' ? rank => gradeScale[rank - 1] ?? '' : undefined}/>
                {showZero && <ReferenceLine y={0} stroke="var(--muted-foreground)"/>}
                {periods.map((period, index) => (
                  <Bar key={period.id} name={period.label} barSize={barWidth} fill={`var(--color-period-${index})`}
                    dataKey={(employee: EmployeeGroup) => metricValue(employee.results.get(period.id))}
                    minPointSize={metric === 'score' ? 2 : 0} isAnimationActive={false}
                    shape={shape => {
                      const employee: EmployeeGroup = shape.payload;
                      const row = employee.results.get(period.id);
                      const value = metricValue(row);
                      if (!row || value === null) return null;
                      const valueLabel = metric === 'score' ? formatReportScore(value) : gradeScale[value - 1];
                      return <ResultColumn {...shape} row={row} period={period} valueLabel={valueLabel}/>;
                    }}/>
                ))}
              </BarChart>
            </ChartContainer>
          </div>
        )}
      </CardContent>
    </Card>
  </section>;
}

function EmployeeResults({ rows, gradeOptions }: { rows: EmployeeReportResult[]; gradeOptions: ReportOptions['grades'] }) {
  const { periods, employees } = useMemo(() => groupEmployeeResults(rows), [rows]);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const displayed = focusedId === null ? employees : employees.filter(employee => employee.id === focusedId);
  const nameCounts = new Map<string, number>();
  for (const { name } of employees) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  const employeeLabels = new Map(employees.map(({ id, name, code }) => [
    id, nameCounts.get(name) === 1 ? name : `${name} · ${code}`,
  ]));
  const recordedGrades = new Set(rows.map(row => row.officialGrade));
  const gradeScale = gradeOptions.filter(grade => grade.assignable || recordedGrades.has(grade.value))
    .map(grade => grade.value);
  const scoreWidth = rows.reduce((width, row) => Math.max(width, formatReportScore(row.officialScore).length * 8 + 16), 92);
  const periodWidth = periods.reduce((width, period) =>
    Math.max(width, period.label.length * 7 + 16, (period.disambiguator?.length ?? 0) * 7 + 16), scoreWidth);

  return <div className="flex min-w-0 flex-col gap-5">
    {employees.length > 1 && <Card>
      <CardHeader>
        <CardTitle><h2>Nhân viên trên biểu đồ</h2></CardTitle>
        <CardDescription>Chọn tên để xem riêng một nhân viên trên cả hai biểu đồ.</CardDescription>
      </CardHeader>
      <CardContent className="flex max-h-40 flex-wrap items-center gap-2 overflow-y-auto">
        <Button type="button" size="sm" variant={focusedId === null ? 'secondary' : 'outline'}
          aria-pressed={focusedId === null} onClick={() => setFocusedId(null)}>
          Tất cả nhân viên
        </Button>
        {employees.map(employee => <Button key={employee.id} type="button" size="sm"
          variant={focusedId === employee.id ? 'secondary' : 'outline'} className="h-auto min-h-8 whitespace-normal"
          aria-pressed={focusedId === employee.id} onClick={() => setFocusedId(employee.id)}>
          {employee.name} · {employee.code}
        </Button>)}
      </CardContent>
    </Card>}
    <EmployeeColumnChart metric="score" periods={periods} periodWidth={periodWidth}
      employees={displayed} employeeLabels={employeeLabels} gradeScale={gradeScale}/>
    <EmployeeColumnChart metric="grade" periods={periods} periodWidth={periodWidth}
      employees={displayed} employeeLabels={employeeLabels} gradeScale={gradeScale}/>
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
  return <EmployeeResults rows={response.rows} gradeOptions={gradeOptions}/>;
}
