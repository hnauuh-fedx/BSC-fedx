import { reportsApi } from './reports-api';

export async function downloadReportExcel(params: Record<string, string | number | undefined>) {
  const result = await reportsApi.export(params);
  const url = URL.createObjectURL(result.blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = result.fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}
