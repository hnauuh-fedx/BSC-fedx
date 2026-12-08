import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BscReportFilterDto } from './reports.dto';

export function assertReportPeriod(query: BscReportFilterDto) {
  const { cycleId, year, quarter, month } = query;
  if ((cycleId && year) || (!year && (quarter || month))
    || (month && quarter && Math.ceil(month / 3) !== quarter)) {
    throw new BadRequestException({
      code: 'BSC_REPORT_PERIOD_INVALID',
      message: 'Hãy chọn một kỳ BSC, một quý hoặc một năm. Tháng phải thuộc phạm vi thời gian đã chọn.',
    });
  }
}

export function reportMonthRange({ quarter, month }: BscReportFilterDto): [number, number] {
  if (month) return [month, month];
  return quarter ? [(quarter - 1) * 3 + 1, quarter * 3] : [1, 12];
}

export function calendarCycleWhere(query: BscReportFilterDto): Prisma.bsc_cyclesWhereInput {
  const [start, end] = reportMonthRange(query);
  return { cycle_type: 'MONTH', year: query.year, month: { gte: start, lte: end } };
}

export function reportPeriodLabel(query: BscReportFilterDto, cycleName?: string): string {
  if (query.month) return `Tháng ${query.month}/${query.year}`;
  if (query.quarter) return `Quý ${query.quarter}/${query.year}`;
  return query.year ? `Năm ${query.year}` : cycleName ?? 'Tất cả kỳ';
}
