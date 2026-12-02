import ExcelJS from 'exceljs';
import type { LabourEarned } from '@/lib/labourEarned';
import { buildMatrix, monthLabel, periodLabel, type Pair } from '@/lib/labourEarnedMatrix';
import { metalTypeLabel, type MetalType } from '@/lib/metalType';

// Excel download of the Labour Earned vs Chart month matrix, as on screen:
// Month rows, one column group per company (or factory) with Labour Earned /
// Chart Calculated under it, Grand Total columns, a totals row, the Month
// column and header rows frozen. Months with no postings are left blank.

const NUM = '#,##0.00';

export async function labourEarnedWorkbook(
  data: LabourEarned,
  opts: { company: number | null; from: string | null; to: string | null; metalType: MetalType | null },
): Promise<ExcelJS.Buffer> {
  const m = buildMatrix(data, opts.company, opts.from, opts.to);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Labour vs Chart', { views: [{ state: 'frozen', xSplit: 1, ySplit: 4 }] });

  const company = opts.company != null ? data.companies.find((c) => c.id === opts.company)?.name : null;
  ws.getCell(1, 1).value = `Labour Earned vs Chart Calculated${company ? ` — ${company} by factory` : ' — by company'}`;
  ws.getCell(1, 1).font = { bold: true, size: 13 };
  ws.getCell(2, 1).value = [
    `Period: ${opts.from ? periodLabel(opts.from) : 'first'} – ${opts.to ? periodLabel(opts.to) : 'last'}`,
    `Metal: ${opts.metalType ? metalTypeLabel(opts.metalType) : 'All'}`,
    `Currency: ${data.currencies.join(', ') || '—'}`,
    'Blank = no postings',
  ].join('   ·   ');
  ws.getCell(2, 1).font = { size: 9, color: { argb: 'FF64748B' } };

  const groups = [...m.columns.map((c) => c.name), 'Grand Total'];
  const head = { bold: true };
  const fill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  ws.getCell(3, 1).value = 'Month';
  ws.mergeCells(3, 1, 4, 1);
  groups.forEach((name, g) => {
    const c = 2 + g * 2;
    ws.getCell(3, c).value = name;
    ws.mergeCells(3, c, 3, c + 1);
    ws.getCell(4, c).value = 'Labour Earned';
    ws.getCell(4, c + 1).value = 'Chart Calculated';
  });
  for (const r of [3, 4]) {
    ws.getRow(r).eachCell((cell) => {
      cell.font = head;
      cell.fill = fill;
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = { bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } } };
    });
  }

  const put = (row: number, col: number, p: Pair | null) => {
    if (!p) return;
    ws.getCell(row, col).value = p.labour;
    ws.getCell(row, col + 1).value = p.chart;
  };
  m.months.forEach((month, i) => {
    const row = 5 + i;
    ws.getCell(row, 1).value = monthLabel(month);
    m.cells[i].forEach((p, j) => put(row, 2 + j * 2, p));
    put(row, 2 + m.columns.length * 2, m.rowTotals[i]);
  });
  const totalRow = 5 + m.months.length;
  ws.getCell(totalRow, 1).value = 'Total';
  m.columnTotals.forEach((p, j) => put(totalRow, 2 + j * 2, p));
  put(totalRow, 2 + m.columns.length * 2, m.grand);
  ws.getRow(totalRow).font = head;
  ws.getRow(totalRow).eachCell((cell) => {
    cell.border = { top: { style: 'thin' } };
  });

  ws.getColumn(1).width = 12;
  for (let c = 2; c < 2 + groups.length * 2; c++) {
    ws.getColumn(c).width = 16;
    ws.getColumn(c).numFmt = NUM;
  }
  return wb.xlsx.writeBuffer();
}
