'use client';

import { totalOf, type CostGroup } from '@/lib/skuCost';
import { buildCostMatrix, pairDiff } from '@/lib/skuMatrix';

// PDF downloads of the SKU Wise Labour Comparison, made in the browser with
// jsPDF (loaded only when asked for), with the same rows, subtotals and
// colours as the screen and the Excel file. Landscape A4.

const f = (v: number | null | undefined, d = 2) => (v == null ? '—' : v.toFixed(d));
type Cell = string | { content: string; colSpan?: number; rowSpan?: number; styles?: Record<string, unknown> };
type RGB = [number, number, number];
const GREEN: RGB = [220, 252, 231];
const RED: RGB = [254, 226, 226];
const BLUE: RGB = [239, 246, 255];
const HEAD: RGB = [241, 245, 249];

async function newDoc(title: string, subtitle: string) {
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  doc.setFontSize(12);
  doc.text(title, 30, 30);
  doc.setFontSize(8);
  doc.setTextColor(100);
  doc.text(subtitle, 30, 44);
  doc.setTextColor(0);
  return { doc, autoTable };
}

export async function matrixPdf(groups: CostGroup[], opts: { title: string; subtitle: string; columns: 'factory' | 'invoice'; file: string; exMetal?: boolean }) {
  const { doc, autoTable } = await newDoc(opts.title, opts.subtitle);
  const m = buildCostMatrix(groups, { exMetal: opts.exMetal });
  const span = 3 + groups.length * 4;
  const head: Cell[][] = [
    [
      { content: 'Description', colSpan: 3, rowSpan: 2 },
      ...groups.map((g, i) => ({
        content: `${opts.columns === 'factory' ? `${g.company} › ${g.factory}` : `${g.invNo} · ${g.invDt}`}\n${g.invoices} inv · ${g.qty} pcs${g.specDiffers.length ? ' · spec differs' : ''}${m.incomplete[i] ? ' · cost incomplete' : ''}`,
        colSpan: 4,
      })),
    ],
    [],
    ['Type', 'Code / Description', 'Basis', ...groups.flatMap(() => ['Wt/pc', 'Pcs/pc', 'Rate', 'Amt/pc'])],
  ];
  const body: Cell[][] = [];
  const amountRow = (label: string, vals: (number | null)[], fill: (i: number) => RGB | null = () => null, text: (v: number, i: number) => string = (v) => f(v), base: RGB | null = null) => {
    body.push([
      { content: label, colSpan: 3, styles: { fontStyle: 'bold', ...(base ? { fillColor: base } : {}) } },
      ...vals.map((v, i): Cell => ({ content: v == null ? '—' : text(v, i), colSpan: 4, styles: { fontStyle: 'bold', ...((fill(i) ?? base) ? { fillColor: fill(i) ?? base } : {}) } })),
    ]);
  };
  for (const s of m.sections) {
    if (s.rows.length === 0 && s.id === 'CHARGE') continue;
    body.push([{ content: s.title.toUpperCase(), colSpan: span, styles: { fillColor: HEAD, fontStyle: 'bold', halign: 'left' } }]);
    for (const row of s.rows) {
      body.push([
        row.type,
        row.type === row.label ? (row.cells.find((c) => c?.detail)?.detail ?? '') : row.label,
        row.basis ?? '',
        ...row.cells.flatMap((c, i): Cell[] =>
          !c
            ? ['—', '—', '—', '—']
            : [
                c.weightPerPc != null ? `${f(c.weightPerPc, 3)}${c.unit ? ` ${c.unit}` : ''}` : '—',
                f(c.pcsPerPc ?? c.qtyPerPc),
                f(c.rate),
                { content: `${f(c.amountPerPc)}${!c.complete && c.amountPerPc != null ? '*' : ''}`, styles: row.tones[i] ? { fillColor: row.tones[i] === 'low' ? GREEN : RED } : {} },
              ],
        ),
      ]);
    }
    amountRow(s.subtotalLabel, s.subtotal, (i) => (s.id === 'LABOUR' ? (i === m.bestLabour ? GREEN : i === m.worstLabour ? RED : null) : null), (v, i) => `${f(v)}${s.id === 'COMPONENT' && m.incomplete[i] ? '*' : ''}${s.id === 'LABOUR' && i === m.bestLabour ? ' · Lowest labour' : ''}`);
    if (s.id === 'LABOUR') amountRow('Chart-calculated labour / pc', m.chart);
  }
  amountRow(m.exMetal ? 'Total manufacturing cost excl. metal / pc' : 'Total manufacturing cost / pc', m.total, (i) => (i === m.bestTotal ? GREEN : i === m.worstTotal ? RED : null), (v, i) => `${f(v)}${i === m.bestTotal ? ' · Lowest total' : ''}`, BLUE);
  amountRow('Difference vs lowest total', m.diffAmount, () => null, (v, i) => `${v > 0 ? '+' : ''}${f(v)} · ${f(m.diffPct[i])}%`);
  amountRow('Labour difference vs lowest', m.labourDiffAmount, () => null, (v, i) => `${v > 0 ? '+' : ''}${f(v)} · ${f(m.labourDiffPct[i])}%`);

  autoTable(doc, {
    head: head.filter((r) => r.length),
    body,
    startY: 54,
    theme: 'grid',
    styles: { fontSize: 6.5, cellPadding: 2, halign: 'right' },
    headStyles: { fillColor: HEAD, textColor: 30, halign: 'center' },
    columnStyles: { 0: { halign: 'left', cellWidth: 55 }, 1: { halign: 'left', cellWidth: 95 }, 2: { halign: 'left', cellWidth: 40 } },
    margin: { left: 30, right: 30 },
  });
  const y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 500;
  doc.setFontSize(7);
  doc.setTextColor(100);
  doc.text('Green = lowest, red = higher (comparable basis) · — = not available in source · 0.00 = actual zero · * = component cost incomplete, not compared · USD per single piece', 30, y + 14);
  doc.save(`${opts.file}.pdf`);
}

const stonePcs = (g: CostGroup) => g.rows.filter((x) => x.section === 'COMPONENT' && x.pcsPerPc != null).reduce((t, x) => t + x.pcsPerPc!, 0);
const mainLabour = (g: CostGroup) => g.rows.filter((x) => x.section === 'LABOUR' && x.amountPerPc != null).sort((a, b) => b.amountPerPc! - a.amountPerPc!)[0];

// Tab 2: the cards' figures, the invoice table and (two invoices ticked) their difference.
export async function intraPdf(
  data: { total: CostGroup; invoices: CostGroup[]; stats: Record<string, number | null> },
  opts: { title: string; file: string; exMetal?: boolean; compare: CostGroup[] },
) {
  const exMetal = !!opts.exMetal;
  const s = data.stats;
  const { doc, autoTable } = await newDoc(
    opts.title,
    `Lowest ${f(s.lowest)} · Highest ${f(s.highest)} · Weighted avg ${f(s.weightedAverage)} · Latest ${f(s.latest)} · Difference ${f(s.differenceAmount)} (${f(s.differencePct)}%) · ` +
      `${s.invoices} invoices · ${s.qty} pcs · USD per piece${exMetal ? ' · excl. metal' : ''} · green = below weighted average, red = above`,
  );
  const avg = { labour: data.total.labourPerPc, other: data.total.chargesPerPc, total: totalOf(data.total, exMetal) };
  const tone = (v: number | null, a: number | null) => (v == null || a == null || Math.abs(v - a) < 0.005 ? null : v < a ? GREEN : RED);
  const comp = (g: CostGroup) => (exMetal ? (g.componentPerPc ?? 0) - (g.metalPerPc ?? 0) : g.componentPerPc);
  const row = (g: CostGroup, label: string, date: string, toned: boolean): Cell[] => {
    const lab = mainLabour(g);
    const c = (v: number | null, a: number | null): Cell => ({ content: f(v), styles: toned && tone(v, a) ? { fillColor: tone(v, a) } : {} });
    return [
      label,
      date,
      String(g.qty),
      f(g.metalGramsPerPc, 3),
      stonePcs(g) ? f(stonePcs(g)) : '—',
      f(comp(g)),
      lab?.rate != null ? `${f(lab.rate)} ${(lab.basis ?? '').replace('per ', '/ ')}` : '—',
      c(g.labourPerPc, avg.labour),
      f(g.chartPerPc),
      c(g.chargesPerPc, avg.other),
      c(totalOf(g, exMetal), avg.total),
    ];
  };
  autoTable(doc, {
    head: [['Invoice no', 'Date', 'Qty', 'Avg wt/pc', 'Comp pcs/pc', 'Comp cost/pc', 'Labour rate', 'Labour/pc', 'Chart labour/pc', 'Other/pc', 'Total/pc']],
    body: [...data.invoices.map((g) => row(g, g.invNo ?? '', g.invDt ?? '', true)), row(data.total, 'Weighted avg', '', false).map((c) => (typeof c === 'string' ? { content: c, styles: { fontStyle: 'bold', fillColor: HEAD } } : { ...c, styles: { ...c.styles, fontStyle: 'bold' } }))],
    startY: 54,
    theme: 'grid',
    styles: { fontSize: 8, halign: 'right' },
    columnStyles: { 0: { halign: 'left' }, 1: { halign: 'left' } },
    headStyles: { fillColor: HEAD, textColor: 30 },
  });
  if (opts.compare.length === 2) {
    const p = pairDiff(opts.compare[0], opts.compare[1], exMetal);
    const y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 300;
    doc.setFontSize(10);
    doc.text(`${p.dearer.invNo} costs ${f(p.difference)} more per piece than ${p.cheaper.invNo}${p.differencePct != null ? ` (+${f(p.differencePct)}%)` : ''}`, 30, y + 22);
    doc.setFontSize(7);
    doc.setTextColor(153, 27, 27);
    doc.text(p.chips.map((c) => `${c.text}: ${c.amount > 0 ? '+' : ''}${c.amount.toFixed(2)}`).join('  ·  ').slice(0, 260), 30, y + 34);
    doc.setTextColor(0);
    autoTable(doc, {
      head: [['Line (per piece)', `${p.cheaper.invNo} · ${p.cheaper.invDt}`, `${p.dearer.invNo} · ${p.dearer.invDt}`, 'Difference']],
      body: p.lines.map((l): Cell[] => [
        { content: l.label, styles: l.kind !== 'row' ? { fontStyle: 'bold' } : {} },
        f(l.a),
        f(l.b),
        { content: l.diff == null ? '—' : `${l.diff > 0 ? '+' : ''}${f(l.diff)}`, styles: l.diff && Math.abs(l.diff) >= 0.005 ? { fillColor: l.diff > 0 ? RED : GREEN } : {} },
      ]),
      startY: y + 42,
      theme: 'grid',
      styles: { fontSize: 8, halign: 'right' },
      columnStyles: { 0: { halign: 'left', cellWidth: 260 } },
      headStyles: { fillColor: HEAD, textColor: 30 },
      tableWidth: 520,
    });
  }
  doc.save(`${opts.file}.pdf`);
}
