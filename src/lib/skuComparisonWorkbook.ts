import ExcelJS from 'exceljs';
import { NextResponse } from 'next/server';
import { totalOf, type CostGroup } from '@/lib/skuCost';
import { buildCostMatrix, pairDiff, type Tone } from '@/lib/skuMatrix';

// Excel downloads of the SKU Wise Labour Comparison, laid out as on screen:
// Type / Code-Description / Basis, then one column group per factory (company
// above) or invoice with Wt/pc · Pcs/pc · Rate · Amt/pc, section subtotals, chart
// labour, the total and the differences. Green = lowest, red = higher (like-
// for-like columns only). Blank = not available; 0 = a real zero.

const NUM = '#,##0.00';
const NUM4 = '#,##0.0000';
const W3 = '#,##0.000';
const GREEN = 'FFDCFCE7';
const RED = 'FFFEE2E2';
const HEAD = 'FFF1F5F9';
const TOTAL = 'FFEFF6FF';
const fill = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const toneFill = (t: Tone) => (t === 'low' ? fill(GREEN) : t === 'high' ? fill(RED) : undefined);

export function xlsxResponse(body: ExcelJS.Buffer, name: string) {
  return new NextResponse(new Uint8Array(body as ArrayBuffer), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${name.replace(/[^\w.-]+/g, '_')}-${new Date().toISOString().slice(0, 10)}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  });
}

function addMatrixSheet(wb: ExcelJS.Workbook, name: string, groups: CostGroup[], opts: { title: string; columns: 'factory' | 'invoice'; exMetal?: boolean }) {
  const m = buildCostMatrix(groups, { exMetal: opts.exMetal });
  const D = 3; // description columns: Type, Code / Description, Basis
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', xSplit: D, ySplit: 5 }] });
  ws.getCell(1, 1).value = opts.title;
  ws.getCell(1, 1).font = { bold: true, size: 13 };
  ws.getCell(2, 1).value = `Values per single piece · USD${opts.exMetal ? ' · totals exclude the metal value' : ''} · blank = not available in source · 0.00 = actual zero · green = lowest, red = higher (comparable basis)`;
  ws.getCell(2, 1).font = { size: 9, color: { argb: 'FF64748B' } };

  ['Type', 'Code / Description', 'Basis'].forEach((h, k) => {
    ws.getCell(3, k + 1).value = k === 0 ? 'Description' : '';
    ws.getCell(5, k + 1).value = h;
  });
  ws.mergeCells(3, 1, 4, D);
  const col0 = (g: number) => D + 1 + g * 4;
  groups.forEach((g, i) => {
    const c = col0(i);
    ws.getCell(3, c).value = opts.columns === 'factory' ? `${g.company} › ${g.factory}${g.specDiffers.length ? ' (spec differs)' : ''}` : `${g.invNo} · ${g.invDt}`;
    ws.getCell(4, c).value = `${g.invoices} invoice${g.invoices === 1 ? '' : 's'} · ${g.qty} pcs${m.incomplete[i] ? ' · component cost incomplete' : ''}`;
    ws.mergeCells(3, c, 3, c + 3);
    ws.mergeCells(4, c, 4, c + 3);
    ['Wt / pc', 'Pcs / pc', 'Rate', 'Amt / pc'].forEach((h, k) => (ws.getCell(5, c + k).value = h));
  });
  for (const row of [3, 4, 5]) {
    ws.getRow(row).eachCell((cell) => {
      cell.font = { bold: row !== 4, size: row === 4 ? 9 : 11 };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.fill = fill(HEAD);
    });
  }

  let r = 6;
  const put = (row: number, col: number, v: number | null | undefined, fmt: string, f?: ExcelJS.Fill) => {
    if (v == null) return;
    const cell = ws.getCell(row, col);
    cell.value = v;
    cell.numFmt = fmt;
    if (f) cell.fill = f;
  };
  const amountRow = (label: string, vals: (number | null)[], fills: (i: number) => ExcelJS.Fill | undefined = () => undefined, fmt = NUM, bold = true) => {
    ws.getCell(r, 1).value = label;
    ws.getRow(r).font = { bold };
    vals.forEach((v, i) => put(r, col0(i) + 3, v, fmt, fills(i)));
    r++;
  };
  for (const s of m.sections) {
    if (s.rows.length === 0 && s.id === 'CHARGE') continue;
    ws.getCell(r, 1).value = s.title.toUpperCase();
    ws.getRow(r).font = { bold: true, color: { argb: 'FF334155' } };
    r++;
    for (const row of s.rows) {
      ws.getCell(r, 1).value = row.type;
      ws.getCell(r, 2).value = row.type === row.label ? (row.cells.find((c) => c?.detail)?.detail ?? '') : row.label;
      ws.getCell(r, 3).value = row.basis ?? '';
      row.cells.forEach((c, i) => {
        if (!c) return;
        const base = col0(i);
        put(r, base, c.weightPerPc, W3);
        put(r, base + 1, c.pcsPerPc ?? c.qtyPerPc, W3);
        put(r, base + 2, c.rate, NUM4);
        put(r, base + 3, c.amountPerPc, NUM, toneFill(row.tones[i]));
      });
      r++;
    }
    amountRow(s.subtotalLabel, s.subtotal, (i) => (s.id === 'LABOUR' ? (i === m.bestLabour ? fill(GREEN) : i === m.worstLabour ? fill(RED) : undefined) : undefined));
    if (s.id === 'LABOUR') amountRow('Chart-calculated labour / pc', m.chart, undefined, NUM, false);
  }
  amountRow(m.exMetal ? 'Total manufacturing cost excl. metal / pc' : 'Total manufacturing cost / pc', m.total, (i) => (i === m.bestTotal ? fill(GREEN) : i === m.worstTotal ? fill(RED) : fill(TOTAL)));
  amountRow('Difference vs lowest total', m.diffAmount, undefined, NUM, false);
  amountRow('Difference vs lowest total %', m.diffPct.map((v) => (v == null ? null : v / 100)), undefined, '0.00%', false);
  amountRow('Labour difference vs lowest', m.labourDiffAmount, undefined, NUM, false);
  amountRow('Labour difference vs lowest %', m.labourDiffPct.map((v) => (v == null ? null : v / 100)), undefined, '0.00%', false);

  ws.getColumn(1).width = 16;
  ws.getColumn(2).width = 30;
  ws.getColumn(3).width = 11;
  for (let c = D + 1; c < D + 1 + groups.length * 4; c++) ws.getColumn(c).width = 11;
}

export async function costMatrixWorkbook(groups: CostGroup[], opts: { title: string; columns: 'factory' | 'invoice'; exMetal?: boolean }) {
  const wb = new ExcelJS.Workbook();
  addMatrixSheet(wb, 'Comparison', groups, opts);
  return wb.xlsx.writeBuffer();
}

type Intra = { total: CostGroup; invoices: (CostGroup & { items: CostGroup[] })[]; stats: Record<string, number | null> };

const stonePcs = (g: CostGroup) => g.rows.filter((x) => x.section === 'COMPONENT' && x.pcsPerPc != null).reduce((t, x) => t + x.pcsPerPc!, 0);
const mainLabour = (g: CostGroup) => g.rows.filter((x) => x.section === 'LABOUR' && x.amountPerPc != null).sort((a, b) => b.amountPerPc! - a.amountPerPc!)[0];

export async function intraWorkbook(data: Intra, opts: { sku: string; exMetal?: boolean; compare: CostGroup[] }) {
  const exMetal = !!opts.exMetal;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Invoices', { views: [{ state: 'frozen', ySplit: 4 }] });
  ws.getCell(1, 1).value = `SKU ${opts.sku} — ${data.total.company} › ${data.total.factory} — Intra-Factory Price Variation`;
  ws.getCell(1, 1).font = { bold: true, size: 13 };
  const s = data.stats;
  ws.getCell(2, 1).value =
    `Lowest ${s.lowest ?? '—'} · Highest ${s.highest ?? '—'} · Weighted avg ${s.weightedAverage ?? '—'} · Latest ${s.latest ?? '—'} · ` +
    `Difference ${s.differenceAmount ?? '—'} (${s.differencePct ?? '—'}%) · ${s.invoices} invoices · ${s.qty} pcs · USD per piece${exMetal ? ' · excl. metal' : ''} · green = below weighted average, red = above`;
  ws.getCell(2, 1).font = { size: 9, color: { argb: 'FF64748B' } };
  const head = ['Invoice no', 'Date', 'Qty', 'Avg wt / pc', 'Comp pcs / pc', 'Comp cost / pc', 'Labour rate', 'Labour / pc', 'Chart labour / pc', 'Other / pc', 'Total / pc'];
  head.forEach((h, i) => Object.assign(ws.getCell(4, i + 1), { value: h, font: { bold: true }, fill: fill(HEAD) }));
  const avg = { labour: data.total.labourPerPc, other: data.total.chargesPerPc, total: totalOf(data.total, exMetal) };
  const vsAvg = (v: number | null, a: number | null) => (v == null || a == null || Math.abs(v - a) < 0.005 ? undefined : fill(v < a ? GREEN : RED));
  const comp = (g: CostGroup) => (exMetal ? (g.componentPerPc ?? 0) - (g.metalPerPc ?? 0) : g.componentPerPc);
  const write = (row: number, g: CostGroup, label: string, date: string | null, toned: boolean) => {
    const lab = mainLabour(g);
    const vals: [number | string | null, string?, ExcelJS.Fill?][] = [
      [label],
      [date],
      [g.qty, '0'],
      [g.metalGramsPerPc, W3],
      [stonePcs(g) || null, NUM],
      [comp(g), NUM],
      [lab?.rate != null ? `${lab.rate.toFixed(2)} ${(lab.basis ?? '').replace('per ', '/ ')}` : null],
      [g.labourPerPc, NUM, toned ? vsAvg(g.labourPerPc, avg.labour) : undefined],
      [g.chartPerPc, NUM],
      [g.chargesPerPc, NUM, toned ? vsAvg(g.chargesPerPc, avg.other) : undefined],
      [totalOf(g, exMetal), NUM, toned ? vsAvg(totalOf(g, exMetal), avg.total) : undefined],
    ];
    vals.forEach(([v, fmt, f], i) => {
      if (v == null) return;
      const c = ws.getCell(row, i + 1);
      c.value = v;
      if (fmt) c.numFmt = fmt;
      if (f) c.fill = f;
    });
  };
  data.invoices.forEach((inv, k) => write(5 + k, inv, inv.invNo ?? '', inv.invDt, true));
  const tr = 5 + data.invoices.length;
  write(tr, data.total, 'Weighted avg', null, false);
  ws.getRow(tr).font = { bold: true };
  ws.getRow(tr).eachCell((c) => (c.fill = fill(HEAD)));
  [14, 12, 8, 11, 12, 13, 13, 11, 13, 10, 11].forEach((w, i) => (ws.getColumn(i + 1).width = w));

  // Two invoices: the line-by-line difference, as on screen.
  if (opts.compare.length === 2) {
    const p = pairDiff(opts.compare[0], opts.compare[1], exMetal);
    const ps = wb.addWorksheet('Compare 2 invoices');
    ps.getCell(1, 1).value = `${p.dearer.invNo} costs ${p.difference ?? '—'} more per piece than ${p.cheaper.invNo}${p.differencePct != null ? ` (+${p.differencePct}%)` : ''}`;
    ps.getCell(1, 1).font = { bold: true, size: 13 };
    ps.getCell(2, 1).value = p.chips.map((c) => `${c.text}: ${c.amount > 0 ? '+' : ''}${c.amount.toFixed(2)}`).join(' · ');
    ps.getCell(2, 1).font = { size: 9, color: { argb: 'FF991B1B' } };
    ['Line (per piece)', `${p.cheaper.invNo} · ${p.cheaper.invDt}`, `${p.dearer.invNo} · ${p.dearer.invDt}`, 'Difference'].forEach((h, i) => Object.assign(ps.getCell(4, i + 1), { value: h, font: { bold: true }, fill: fill(HEAD) }));
    p.lines.forEach((l, k) => {
      const row = 5 + k;
      ps.getCell(row, 1).value = l.label;
      [l.a, l.b, l.diff].forEach((v, i) => v != null && Object.assign(ps.getCell(row, i + 2), { value: v, numFmt: NUM }));
      if (l.diff && Math.abs(l.diff) >= 0.005) ps.getCell(row, 4).fill = fill(l.diff > 0 ? RED : GREEN);
      if (l.kind !== 'row') ps.getRow(row).font = { bold: true };
    });
    [44, 18, 18, 14].forEach((w, i) => (ps.getColumn(i + 1).width = w));
  } else if (opts.compare.length > 2) {
    addMatrixSheet(wb, 'Compare invoices', opts.compare, { title: `SKU ${opts.sku} — ${data.total.factory}: selected invoices`, columns: 'invoice', exMetal });
  }
  addMatrixSheet(wb, 'All invoices breakup', data.invoices, { title: `SKU ${opts.sku} — ${data.total.factory}: every invoice`, columns: 'invoice', exMetal });
  return wb.xlsx.writeBuffer();
}
