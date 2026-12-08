import type { ReportOptions } from './reports.types';

export const ALL_PERIODS = 'ALL';
type CalendarPeriod = { mode: 'quarter'; year: number; quarter: number; month?: number }
  | { mode: 'year'; year: number; month?: number };
export type ReportPeriod = { mode: 'cycle'; cycleId: string } | CalendarPeriod;
export type ReportCycle = ReportOptions['cycles'][number];

function numberParam(params: URLSearchParams, key: string, min: number, max: number) {
  const value = Number(params.get(key));
  return Number.isInteger(value) && value >= min && value <= max ? value : undefined;
}

export function readReportPeriod(params: URLSearchParams): ReportPeriod {
  const year = numberParam(params, 'year', 2000, 2200);
  if (!year) return { mode: 'cycle', cycleId: params.get('cycleId') ?? '' };
  const quarter = numberParam(params, 'quarter', 1, 4);
  const month = numberParam(params, 'month', 1, 12);
  if (!quarter) return { mode: 'year', year, month };
  return { mode: 'quarter', year, quarter, month: month && Math.ceil(month / 3) === quarter ? month : undefined };
}

export function reportPeriodParams(period: ReportPeriod) {
  if (period.mode === 'cycle') return {
    cycleId: period.cycleId === ALL_PERIODS ? undefined : period.cycleId || undefined,
  };
  return { year: period.year, quarter: period.mode === 'quarter' ? period.quarter : undefined, month: period.month };
}

export function writeReportPeriod(params: URLSearchParams, period: ReportPeriod) {
  if (period.mode === 'cycle' && period.cycleId) params.set('cycleId', period.cycleId);
  if (period.mode === 'cycle') return;
  params.set('year', String(period.year));
  if (period.mode === 'quarter') params.set('quarter', String(period.quarter));
  if (period.month) params.set('month', String(period.month));
}

function periodHeading(period: ReportPeriod, cycles: ReportCycle[]) {
  if (period.mode === 'cycle') {
    if (period.cycleId === ALL_PERIODS) return 'Tất cả kỳ';
    return cycles.find(cycle => cycle.id === period.cycleId)?.name ?? 'Chưa có kỳ BSC';
  }
  if (period.month) return `Tháng ${period.month}/${period.year}`;
  return period.mode === 'quarter' ? `Quý ${period.quarter}/${period.year}` : `Năm ${period.year}`;
}

export function reportScopeHeading(period: ReportPeriod, options: ReportOptions | null, filters: {
  departmentId?: string; workGroupId?: string; employeeId?: string;
}) {
  const { departmentId, workGroupId, employeeId } = filters;
  return [
    periodHeading(period, options?.cycles ?? []),
    options?.departments.find(item => item.id === departmentId)?.name,
    options?.workGroups?.find(item => item.id === workGroupId)?.name,
    options?.employees.find(item => item.id === employeeId)?.full_name,
  ].filter(Boolean).join(' · ');
}
