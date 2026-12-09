import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Rectangle, ReferenceLine, Text, XAxis, YAxis, type BarShapeProps } from 'recharts';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ChartContainer } from '@/components/ui/chart';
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
};
type EmployeeGroup = {
  id: string;
  name: string;
  code: string;
  results: Map<string, EmployeeReportResult>;
};

const periodColors = [1, 3, 2, 4].map(index => `var(--chart-${index})`);
const chartMargin = { right: 10, bottom: 6, left: 4 };
const yAxisWidth = 46;
const axisWidth = chartMargin.left + yAxisWidth + chartMargin.right;
const plotHeight = 226;

const formatChartScore = (score: number) => formatReportScore(score).replace(/,00$/, '');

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
      });
    }
  }

  const sortedPeriods = [...periods.values()].sort((a, b) =>
    a.monthIndex - b.monthIndex || a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id));
  const labelCounts = new Map<string, number>();
  for (const { label } of sortedPeriods) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  return {
    periods: sortedPeriods.map(period => (labelCounts.get(period.label) ?? 0) > 1
      ? { ...period, disambiguator: period.code }
      : period),
    employees: [...employees.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi') || a.code.localeCompare(b.code)),
  };
}

function periodLabelLines(label: string, width: number) {
  return Math.ceil(label.length * 9 / width);
}

function ResultColumn({ x, y, width, height, fill, period, valueLabel, row, labelWidth }: Pick<BarShapeProps, 'x' | 'y' | 'width' | 'height' | 'fill'> & {
  period: Period;
  valueLabel: string;
  row: EmployeeReportResult;
  labelWidth: number;
}) {
  const center = x + width / 2;
  const top = Math.min(y, y + height);
  const periodLabel = period.disambiguator ? `${period.label} · ${period.disambiguator}` : period.label;
  const codeLines = periodLabelLines(period.disambiguator ?? '', labelWidth);
  return <Link to={`/employee-bsc/${row.id}`} className="group/column"
    aria-label={`Xem BSC của ${row.employeeName} · ${row.employeeCode} · ${periodLabel} · ${valueLabel}`}>
    <Rectangle x={x} y={y} width={width} height={height} fill={fill} radius={3}
      className="group-hover/column:stroke-foreground group-focus-visible/column:stroke-foreground"/>
    <Text x={center} y={top - 21 - codeLines * 14} width={labelWidth} verticalAnchor="end" textAnchor="middle"
      breakAll={periodLabelLines(period.label, labelWidth) > 1} className="fill-muted-foreground text-[11px]">
      {period.label}
    </Text>
    {period.disambiguator && <Text x={center} y={top - 21} width={labelWidth} verticalAnchor="end" textAnchor="middle"
      breakAll={codeLines > 1} className="fill-muted-foreground text-[11px]">{period.disambiguator}</Text>}
    <text x={center} y={top - 6} textAnchor="middle" className="fill-foreground text-xs font-semibold tabular-nums">{valueLabel}</text>
  </Link>;
}

const chartLabels = {
  score: {
    title: 'Điểm BSC theo nhân viên',
    description: 'Nhãn trên cột hiển thị điểm theo tháng. Chiều cao cột thể hiện xếp loại chính thức.',
  },
  grade: {
    title: 'Xếp loại BSC theo nhân viên',
    description: 'Nhãn trên cột hiển thị xếp loại theo tháng. Chiều cao cột thể hiện điểm chính thức.',
  },
};

type Result = {
  id: string;
  row: EmployeeReportResult;
  period: Period;
  value: number;
  valueLabel: string;
  fill: string;
};
type EmployeeColumns = { label: string; columns: Result[] };

function wrapEmployeeColumns(employees: EmployeeColumns[], capacity: number) {
  const rows: EmployeeColumns[][] = [];
  let spaceLeft = 0;
  for (const employee of employees) {
    for (let start = 0; start < employee.columns.length; start += capacity) {
      const columns = employee.columns.slice(start, start + capacity);
      if (spaceLeft < columns.length) {
        rows.push([]);
        spaceLeft = capacity;
      }
      rows[rows.length - 1].push({ label: employee.label, columns });
      spaceLeft -= columns.length;
    }
  }
  return rows;
}

function EmployeeChartRow({ groups, title, slotWidth, labelHeight, domain, gradeScale }: {
  groups: EmployeeColumns[];
  title: string;
  slotWidth: number;
  labelHeight: number;
  domain: [number, number];
  gradeScale?: string[];
}) {
  const columns = groups.flatMap(group => group.columns);
  const labels = new Map<string, { text: string; width: number; offset: number }>();
  let axisHeight = 48;
  for (const { label, columns: group } of groups) {
    const middle = (group.length - 1) / 2;
    const labelWidth = Math.min(group.length * slotWidth - 12, 176);
    labels.set(group[Math.floor(middle)].id, {
      text: label, width: labelWidth, offset: (middle - Math.floor(middle)) * slotWidth,
    });
    axisHeight = Math.max(axisHeight, Math.ceil(label.length * 8 / labelWidth) * 16 + 24);
  }

  const width = columns.length * slotWidth + axisWidth;
  const height = plotHeight + axisHeight + labelHeight + chartMargin.bottom;
  return <ChartContainer config={{}} style={{ width, height }} initialDimension={{ width, height }}>
    <BarChart accessibilityLayer title={title} data={columns} margin={{ ...chartMargin, top: labelHeight }}>
      <CartesianGrid vertical={false}/>
      <XAxis dataKey="id" interval={0} height={axisHeight} tickLine={false} axisLine={false} tickMargin={9}
        tick={({ x, y, payload }) => {
          const label = labels.get(payload.value);
          if (!label) return null;
          return <Text x={Number(x) + label.offset} y={y} width={label.width}
            breakAll={label.text.split(' ').some(word => word.length * 8 > label.width)}
            aria-label={label.text}
            textAnchor="middle" verticalAnchor="start" className="fill-foreground text-xs font-medium">
            {label.text}
          </Text>;
        }}/>
      <YAxis type="number" tickLine={false} axisLine={false} width={yAxisWidth} domain={domain}
        ticks={gradeScale?.map((_, index) => index + 1)}
        tickFormatter={gradeScale ? rank => gradeScale[rank - 1] ?? '' : formatChartScore}/>
      {domain[0] < 0 && <ReferenceLine y={0} stroke="var(--muted-foreground)"/>}
      {groups.slice(0, -1).map(({ columns: group }) => {
        const end = group[group.length - 1].id;
        return <ReferenceLine key={end} x={end} position="end" stroke="var(--border)" strokeDasharray="2 3"/>;
      })}
      <Bar dataKey="value" barSize={40} minPointSize={gradeScale ? 0 : 2} isAnimationActive={false}
        shape={shape => {
          const { row, period, valueLabel, fill }: Result = shape.payload;
          return <ResultColumn {...shape} row={row} period={period} valueLabel={valueLabel} fill={fill} labelWidth={slotWidth - 12}/>;
        }}/>
    </BarChart>
  </ChartContainer>;
}

function EmployeeColumnChart({ metric, periods, employees, employeeLabels, gradeScale }: {
  metric: Metric;
  periods: Period[];
  employees: EmployeeGroup[];
  employeeLabels: Map<string, string>;
  gradeScale: string[];
}) {
  const { title, description } = chartLabels[metric];
  const titleId = `employee-${metric}-chart-title`;
  const chartArea = useRef<HTMLDivElement>(null);
  const [availableWidth, setAvailableWidth] = useState(0);

  useLayoutEffect(() => {
    const element = chartArea.current;
    if (!element) return;
    const measure = () => setAvailableWidth(Math.floor(element.getBoundingClientRect().width));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const showsScoreLabel = metric === 'score';
  const axisGrades = showsScoreLabel ? gradeScale : undefined;
  const gradeRanks = new Map(gradeScale.map((grade, index) => [grade, index + 1]));
  const periodsById = new Map(periods.map((period, index) => [period.id, { period, index }]));
  const groups: EmployeeColumns[] = employees.map(employee => {
    const columns = [...employee.results.values()].flatMap(row => {
      const cycle = periodsById.get(row.cycleId);
      if (!cycle || row.officialScore === null || !row.officialGrade) return [];
      const score = Number(row.officialScore);
      const value = showsScoreLabel ? gradeRanks.get(row.officialGrade) : score;
      if (!Number.isFinite(score) || value === undefined) return [];
      const { period, index } = cycle;
      const valueLabel = showsScoreLabel ? formatChartScore(score) : row.officialGrade;
      return [{ id: row.id, row, period, value, valueLabel, fill: periodColors[index % periodColors.length], index }];
    }).sort((a, b) => a.index - b.index);
    return { label: employeeLabels.get(employee.id) ?? employee.name, columns };
  }).filter(group => group.columns.length > 0);

  const domain: [number, number] = axisGrades ? [0, axisGrades.length] : [0, 1];
  let slotWidth = 84;
  for (const { columns } of groups) {
    for (const { value, valueLabel } of columns) {
      slotWidth = Math.max(slotWidth, valueLabel.length * 8 + 12);
      if (!axisGrades) {
        domain[0] = Math.min(domain[0], value);
        domain[1] = Math.max(domain[1], value);
      }
    }
  }
  const labelHeight = groups.reduce((height, { columns }) => columns.reduce((maximum, { period }) => {
    const labelWidth = slotWidth - 12;
    const lines = periodLabelLines(period.label, labelWidth) + periodLabelLines(period.disambiguator ?? '', labelWidth);
    return Math.max(maximum, lines * 14 + 21);
  }, height), 44);
  const capacity = Math.max(1, Math.floor((availableWidth - axisWidth) / slotWidth));
  const rows = availableWidth > 0 ? wrapEmployeeColumns(groups, capacity) : [];

  return <section aria-labelledby={titleId} className="min-w-0">
    <Card>
      <CardHeader>
        <CardTitle><h2 id={titleId}>{title}</h2></CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="min-w-0">
        <div ref={chartArea} data-slot="employee-chart-rows" className="flex min-w-0 flex-col gap-2 overflow-x-auto">
          {groups.length === 0 ? <EmptyState message={employees.length === 0
            ? 'Không có hồ sơ BSC phù hợp.'
            : 'Chưa có hồ sơ đủ điểm và xếp loại để hiển thị.'}/> : (
            rows.map((row, index) => <EmployeeChartRow key={row[0].columns[0].id} groups={row}
              title={rows.length === 1 ? title : `${title} · Hàng ${index + 1}`}
              slotWidth={slotWidth} labelHeight={labelHeight} domain={domain} gradeScale={axisGrades}/>)
          )}
        </div>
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
    <EmployeeColumnChart metric="score" periods={periods}
      employees={displayed} employeeLabels={employeeLabels} gradeScale={gradeScale}/>
    <EmployeeColumnChart metric="grade" periods={periods}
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
