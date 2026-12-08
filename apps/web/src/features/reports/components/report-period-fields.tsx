import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { FilterSelect } from './bsc-report-filters';
import { ALL_PERIODS, type ReportCycle, type ReportPeriod } from '../report-period';

type Props = {
  id: string;
  cycles: ReportCycle[];
  defaultCycleId: string;
  value: ReportPeriod;
  onChange: (value: ReportPeriod) => void;
  allowAll?: boolean;
};

const modeOptions = [
  { value: 'cycle', label: 'Kỳ' },
  { value: 'quarter', label: 'Quý' },
  { value: 'year', label: 'Năm' },
];

export function ReportPeriodFields({ id, cycles, defaultCycleId, value, onChange, allowAll = false }: Props) {
  const reference = cycles.find(cycle => cycle.id === (value.mode === 'cycle' ? value.cycleId : defaultCycleId))
    ?? cycles.find(cycle => cycle.id === defaultCycleId) ?? cycles[0];
  const now = new Date();
  const year = value.mode === 'cycle' ? reference?.year ?? now.getFullYear() : value.year;
  const quarter = value.mode === 'quarter' ? value.quarter : Math.ceil((reference?.month ?? now.getMonth() + 1) / 3);
  const years = [...new Set([year, ...cycles.map(cycle => cycle.year)])].sort((left, right) => right - left);
  const cycleOptions = cycles.map(cycle => ({ value: cycle.id, label: cycle.name }));
  if (allowAll) cycleOptions.unshift({ value: ALL_PERIODS, label: 'Tất cả kỳ' });

  return <>
    <FilterSelect id={`${id}-mode`} label="Xem theo" value={value.mode} options={modeOptions} onChange={mode => {
      if (mode === 'cycle') onChange({ mode, cycleId: defaultCycleId || cycles[0]?.id || (allowAll ? ALL_PERIODS : '') });
      if (mode === 'quarter') onChange({ mode, year, quarter });
      if (mode === 'year') onChange({ mode, year });
    }}/>
    {value.mode === 'cycle' ? (
      <FilterSelect id={`${id}-cycle`} label="Kỳ BSC" value={value.cycleId}
        onChange={cycleId => onChange({ mode: 'cycle', cycleId })} options={cycleOptions}/>
    ) : (
      <FilterSelect id={`${id}-year`} label="Năm" value={String(year)} options={years.map(item => ({ value: String(item), label: String(item) }))}
        onChange={next => onChange({ ...value, year: Number(next), month: undefined })}/>
    )}
    {value.mode === 'quarter' && <FilterSelect id={`${id}-quarter`} label="Quý" value={String(quarter)}
      options={[1, 2, 3, 4].map(item => ({ value: String(item), label: `Quý ${item}` }))}
      onChange={next => onChange({ ...value, quarter: Number(next), month: undefined })}/>}
    {value.mode !== 'cycle' && value.month && <Field>
      <Button variant="outline" type="button" onClick={() => onChange({ ...value, month: undefined })}>
        Bỏ lọc tháng {value.month}
      </Button>
    </Field>}
  </>;
}
