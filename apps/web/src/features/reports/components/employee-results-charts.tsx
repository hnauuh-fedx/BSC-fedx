import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState, ErrorState, LoadingState } from '../../organization/management-ui';
import { formatReportScore } from '../report-format';
import { reportsApi } from '../reports-api';
import type { EmployeeReportResult } from '../reports.types';

type Filters = Parameters<typeof reportsApi.employeeResults>[0];
type Response = { filters: Filters; attempt: number } & (
  { rows: EmployeeReportResult[] } | { error: string }
);
const gradeOrder = ['A++', 'A+', 'A', 'B', 'C', 'D'];

function EmployeeLabel({ row }: { row: EmployeeReportResult }) {
  const cycleYear = String(row.cycleYear);
  const cycle = row.cycleName.includes(cycleYear) ? row.cycleName : `${row.cycleName}/${cycleYear}`;
  return <div className="min-w-0">
    <Link to={`/employee-bsc/${row.id}`} aria-label={`Xem BSC của ${row.employeeName} · ${row.employeeCode} · ${cycle}`}
      className="break-words font-medium hover:underline">
      {row.employeeName}
    </Link>
    <p className="text-xs text-muted-foreground">{row.employeeCode} · {cycle}</p>
  </div>;
}

function ScoreChart({ rows }: { rows: EmployeeReportResult[] }) {
  let lowest = 0;
  let highest = 100;
  for (const row of rows) {
    const score = Number(row.officialScore);
    lowest = Math.min(lowest, score);
    highest = Math.max(highest, score);
  }
  const minimum = Math.floor(lowest / 10) * 10;
  const maximum = Math.ceil(highest / 10) * 10;
  const positionOf = (score: number) => (score - minimum) / (maximum - minimum) * 100;
  const zero = positionOf(0);
  return <section aria-labelledby="employee-score-chart-title">
    <Card>
      <CardHeader>
        <CardTitle><h2 id="employee-score-chart-title">Điểm BSC theo nhân viên</h2></CardTitle>
        <CardDescription>Điểm chính thức của từng hồ sơ đã duyệt đánh giá.</CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? <EmptyState message="Không có hồ sơ BSC phù hợp."/> : (
          <>
            <div aria-hidden="true" className="mb-2 grid grid-cols-[1fr_auto] gap-x-4 text-xs text-muted-foreground sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_7rem]">
              <span>Nhân viên</span>
              <span className="hidden justify-between sm:flex"><span>{minimum}</span><span>{maximum}</span></span>
              <span className="text-right">Điểm</span>
            </div>
            <ul aria-label="Điểm từng nhân viên" className="max-h-[32rem] divide-y overflow-y-auto">
              {rows.map(row => {
                const point = row.officialScore === null ? null : positionOf(Number(row.officialScore));
                return <li key={row.id} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 py-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_7rem]">
                  <EmployeeLabel row={row}/>
                  <div aria-hidden="true" className="relative order-last col-span-2 h-2 rounded-full bg-muted sm:order-none sm:col-span-1">
                    {point !== null && <div className="absolute inset-y-0 rounded-full bg-chart-1"
                      style={{ left: `${Math.min(zero, point)}%`, width: `${Math.abs(point - zero)}%` }}/>}
                    {minimum < 0 && <div className="absolute inset-y-0 w-px bg-muted-foreground" style={{ left: `${zero}%` }}/>}
                  </div>
                  <span className="text-right text-sm tabular-nums">
                    {row.officialScore === null ? 'Chưa có điểm' : formatReportScore(row.officialScore)}
                  </span>
                </li>;
              })}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  </section>;
}

function GradeChart({ rows }: { rows: EmployeeReportResult[] }) {
  const byGrade = new Map<string | null, EmployeeReportResult[]>();
  for (const row of rows) {
    const group = byGrade.get(row.officialGrade);
    if (group) group.push(row);
    else byGrade.set(row.officialGrade, [row]);
  }
  const otherGrades = [...byGrade.keys()].filter(grade => grade !== null && !gradeOrder.includes(grade));
  const visibleGrades = [...gradeOrder, ...otherGrades, null].filter(grade => byGrade.has(grade));
  return <section aria-labelledby="employee-grade-chart-title">
    <Card>
      <CardHeader>
        <CardTitle><h2 id="employee-grade-chart-title">Xếp loại BSC theo nhân viên</h2></CardTitle>
        <CardDescription>Họ tên và điểm của từng nhân viên trong mỗi nhóm xếp loại.</CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? <EmptyState message="Không có hồ sơ BSC phù hợp."/> : (
          <div className="grid max-h-[32rem] items-start gap-3 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
            {visibleGrades.map(grade => {
              const group = byGrade.get(grade) ?? [];
              return <section key={grade ?? 'ungraded'} className="flex min-w-0 flex-col gap-2 rounded-lg border p-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-medium">{grade === null ? 'Chưa xếp loại' : `Xếp loại ${grade}`}</h3>
                  <Badge variant="secondary">{group.length} hồ sơ</Badge>
                </div>
                <div aria-hidden="true" className="h-1.5 rounded-full bg-muted">
                  <div className="h-full rounded-full bg-chart-2" style={{ width: `${group.length / rows.length * 100}%` }}/>
                </div>
                <ul className="divide-y">
                  {group.map(row => <li key={row.id} className="flex items-start justify-between gap-2 py-2">
                    <EmployeeLabel row={row}/>
                    <span className="shrink-0 text-right text-sm tabular-nums">
                      {row.officialScore === null ? 'Chưa có điểm' : formatReportScore(row.officialScore)}
                    </span>
                  </li>)}
                </ul>
              </section>;
            })}
          </div>
        )}
      </CardContent>
    </Card>
  </section>;
}

export function EmployeeResultsCharts({ filters }: { filters: Filters }) {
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

  const rows = [...response.rows].sort((left, right) => {
    const leftScore = left.officialScore === null ? -Infinity : Number(left.officialScore);
    const rightScore = right.officialScore === null ? -Infinity : Number(right.officialScore);
    return rightScore - leftScore || left.employeeName.localeCompare(right.employeeName, 'vi');
  });
  return <div className="flex min-w-0 flex-col gap-5">
    <ScoreChart rows={rows}/>
    <GradeChart rows={rows}/>
  </div>;
}
