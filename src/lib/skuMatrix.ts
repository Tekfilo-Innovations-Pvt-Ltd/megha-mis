import { totalOf, type CostGroup, type CostRow, type Section } from '@/lib/skuCost';

// The comparison matrix of the SKU Wise Labour Comparison — rows down (by
// section), one column group per factory (Tab 1) or invoice (Tab 2) — shared by
// the page, the Excel download and the PDF so all three agree. Pure.
//
// "Comparable" = like-for-like (no spec difference). Totals are compared only
// between comparable columns whose component cost is complete, so a factory
// with an unpriced stone is never "cheapest" by accident.

export const SECTIONS: { id: Section; title: string; subtotal: string }[] = [
  { id: 'COMPONENT', title: 'Components', subtotal: 'Component cost / pc' },
  { id: 'LABOUR', title: 'Labour', subtotal: 'Labour cost / pc' },
  { id: 'CHARGE', title: 'Other Charges', subtotal: 'Other charges / pc' },
];

export type Tone = 'low' | 'high' | null;

export interface MatrixRow {
  key: string;
  section: Section;
  type: string;
  label: string;
  unit: string | null;
  basis: string | null;
  cells: (CostRow | null)[]; // null = not on that column ("—"), not zero
  tones: Tone[]; // labour / charge amounts: lowest green, higher red (comparable columns only)
  varies: boolean; // differs by more than VARY_PCT between columns
}

export interface MatrixOptions {
  exMetal?: boolean; // compare totals without the metal value
  componentTypes?: string[];
  labourTypes?: string[];
}

export interface CostMatrix {
  groups: CostGroup[];
  exMetal: boolean;
  sections: { id: Section; title: string; subtotalLabel: string; rows: MatrixRow[]; subtotal: (number | null)[] }[];
  incomplete: boolean[]; // component cost incomplete (for the compared total)
  chart: (number | null)[];
  total: (number | null)[];
  bestLabour: number | null;
  worstLabour: number | null;
  bestTotal: number | null;
  worstTotal: number | null;
  diffAmount: (number | null)[]; // total − lowest total
  diffPct: (number | null)[];
  labourDiffAmount: (number | null)[]; // labour − lowest labour
  labourDiffPct: (number | null)[];
}

export const VARY_PCT = 5;
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const pct = (v: number, base: number) => Math.round(((v - base) / base) * 10000) / 100;

function varies(values: (number | null | undefined)[]): boolean {
  const xs = values.filter((v): v is number => v != null);
  if (xs.length < 2) return false;
  const min = Math.min(...xs);
  const max = Math.max(...xs);
  if (min === max) return false;
  return min === 0 ? true : ((max - min) / Math.abs(min)) * 100 > VARY_PCT;
}

// Lowest / highest index among `ok` columns with a value.
function extremes(values: (number | null)[], ok: (i: number) => boolean) {
  let low: number | null = null;
  let high: number | null = null;
  values.forEach((v, i) => {
    if (v == null || !ok(i)) return;
    if (low == null || v < values[low]!) low = i;
    if (high == null || v > values[high]!) high = i;
  });
  if (low != null && high != null && values[low] === values[high]) high = null;
  return { low, high };
}

export function buildCostMatrix(groups: CostGroup[], opts: MatrixOptions = {}): CostMatrix {
  const exMetal = !!opts.exMetal;
  const keep = (r: CostRow) =>
    (r.section !== 'COMPONENT' || !opts.componentTypes?.length || opts.componentTypes.includes(r.type)) &&
    (r.section !== 'LABOUR' || !opts.labourTypes?.length || opts.labourTypes.includes(r.type));
  const comparable = (i: number) => groups[i].specDiffers.length === 0;
  // Component cost complete for the compared total (metal doesn't count when it's left out).
  const incomplete = groups.map((g) => g.rows.some((r) => r.section === 'COMPONENT' && !r.complete && !(exMetal && r.type === 'Metal')) || g.totalPerPc == null);

  const sections = SECTIONS.map((s) => {
    const keys = new Map<string, CostRow>();
    for (const g of groups) for (const r of g.rows) if (r.section === s.id && keep(r) && !keys.has(r.key)) keys.set(r.key, r);
    // A charge that is zero on every column (the ERP's "Alloy" row on nearly
    // every line) says nothing — leave it out.
    if (s.id === 'CHARGE') {
      for (const k of Array.from(keys.keys())) {
        if (groups.every((g) => !g.rows.some((r) => r.key === k && (r.amountPerPc ?? 0) !== 0))) keys.delete(k);
      }
    }
    const rows: MatrixRow[] = Array.from(keys.values()).map((first) => {
      const cells = groups.map((g) => g.rows.find((r) => r.key === first.key) ?? null);
      const amounts = cells.map((c) => c?.amountPerPc ?? null);
      const tones: Tone[] = cells.map(() => null);
      if (s.id !== 'COMPONENT') {
        const { low, high } = extremes(amounts, comparable);
        amounts.forEach((v, i) => {
          if (v == null || !comparable(i) || low == null) return;
          tones[i] = i === low ? 'low' : v > amounts[low]! ? 'high' : null;
        });
        if (high == null) tones.fill(null); // all the same: nothing to colour
      }
      const v =
        s.id === 'COMPONENT'
          ? varies(cells.map((c) => c?.weightPerPc ?? null)) || varies(cells.map((c) => c?.pcsPerPc ?? null)) || varies(amounts)
          : varies(cells.map((c) => (c ? (c.amountPerPc ?? null) : 0)));
      return { key: first.key, section: s.id, type: first.type, label: first.label, unit: first.unit, basis: first.basis, cells, tones, varies: v };
    });
    if (s.id !== 'COMPONENT') rows.sort((a, b) => Math.max(...b.cells.map((c) => c?.amountPerPc ?? 0)) - Math.max(...a.cells.map((c) => c?.amountPerPc ?? 0)));
    const subtotal = groups.map((g) =>
      s.id === 'LABOUR' ? g.labourPerPc : s.id === 'CHARGE' ? g.chargesPerPc : exMetal ? (g.componentPerPc != null && g.metalPerPc != null ? r4(g.componentPerPc - g.metalPerPc) : g.componentPerPc) : g.componentPerPc,
    );
    return { id: s.id, title: s.title, subtotalLabel: exMetal && s.id === 'COMPONENT' ? 'Component cost excl. metal / pc' : s.subtotal, rows, subtotal };
  });

  const labour = groups.map((g) => g.labourPerPc);
  const total = groups.map((g) => totalOf(g, exMetal));
  const lab = extremes(labour, comparable);
  const tot = extremes(total, (i) => comparable(i) && !incomplete[i]);
  const lowTotal = tot.low != null ? total[tot.low] : null;
  const lowLabour = lab.low != null ? labour[lab.low] : null;

  return {
    groups,
    exMetal,
    sections,
    incomplete,
    chart: groups.map((g) => g.chartPerPc),
    total,
    bestLabour: lab.low,
    worstLabour: lab.high,
    bestTotal: tot.low,
    worstTotal: tot.high,
    diffAmount: total.map((v) => (lowTotal != null && v != null ? r4(v - lowTotal) : null)),
    diffPct: total.map((v) => (lowTotal != null && lowTotal > 0 && v != null ? pct(v, lowTotal) : null)),
    labourDiffAmount: labour.map((v) => (lowLabour != null && v != null ? r4(v - lowLabour) : null)),
    labourDiffPct: labour.map((v) => (lowLabour != null && lowLabour > 0 && v != null ? pct(v, lowLabour) : null)),
  };
}

// Why a column costs more than the cheapest: its rows' per-piece differences,
// largest first. For the "why the costs differ" notes of Tab 1.
export function explainDifference(m: CostMatrix, i: number, limit = 4): string[] {
  const best = m.bestTotal;
  if (best == null || best === i) return [];
  const out: { text: string; size: number }[] = [];
  for (const s of m.sections) {
    for (const row of s.rows) {
      if (m.exMetal && row.type === 'Metal') continue;
      const a = row.cells[i];
      const b = row.cells[best];
      if (s.id === 'COMPONENT' && (a?.amountPerPc == null || b?.amountPerPc == null)) {
        const wa = a?.weightPerPc ?? 0;
        const wb = b?.weightPerPc ?? 0;
        if (wb > 0 && Math.abs(wa - wb) / wb > 0.05) out.push({ text: `${row.label}: ${wa.toFixed(3)} vs ${wb.toFixed(3)} ${row.unit ?? ''}/pc`, size: 0 });
        continue;
      }
      const d = (a?.amountPerPc ?? 0) - (b?.amountPerPc ?? 0);
      if (Math.abs(d) < 0.005) continue;
      const why = !b ? 'not charged by the cheapest' : !a ? 'not charged here' : a.rate != null && b.rate != null && Math.abs(a.rate - b.rate) > 1e-6 ? `rate ${a.rate.toFixed(2)} vs ${b.rate.toFixed(2)}` : 'quantity';
      out.push({ text: `${row.label} ${d > 0 ? '+' : ''}${d.toFixed(2)}/pc (${why})`, size: Math.abs(d) });
    }
  }
  return out
    .sort((x, y) => y.size - x.size)
    .slice(0, limit)
    .map((x) => x.text);
}

// ---------- two invoices side by side (Tab 2) ----------

export interface PairLine {
  label: string;
  kind: 'row' | 'subtotal' | 'total';
  a: number | null;
  b: number | null;
  diff: number | null;
}

// `a` = the cheaper invoice, `b` = the dearer one. Lines per component / labour
// row with the section totals, and the reasons ("chips"): component cost, each
// labour row's rate change and quantity change, other charges.
export function pairDiff(x: CostGroup, y: CostGroup, exMetal = false) {
  const [a, b] = (totalOf(x, exMetal) ?? 0) <= (totalOf(y, exMetal) ?? 0) ? [x, y] : [y, x];
  const m = buildCostMatrix([a, b], { exMetal });
  const d = (p: number | null, q: number | null) => (p == null && q == null ? null : r4((q ?? 0) - (p ?? 0)));
  const lines: PairLine[] = [];
  const chips: { text: string; amount: number }[] = [];
  for (const s of m.sections) {
    if (s.rows.length === 0 && s.id === 'CHARGE' && s.subtotal.every((v) => !v)) continue;
    for (const row of s.rows) {
      if (exMetal && row.type === 'Metal') continue;
      const [ca, cb] = row.cells;
      let label = `${row.type === row.label ? row.label : `${row.type} ${row.label}`}`;
      if (s.id === 'COMPONENT' && (ca?.weightPerPc != null || cb?.weightPerPc != null)) {
        const wa = ca?.weightPerPc?.toFixed(3) ?? '—';
        const wb = cb?.weightPerPc?.toFixed(3) ?? '—';
        label += ` · ${wa === wb ? wa : `${wa} → ${wb}`} ${row.unit ?? ''}`;
        if (ca?.pcsPerPc) label += ` · ${ca.pcsPerPc} pcs`;
      } else if (row.basis) label += ` · ${row.basis}`;
      lines.push({ label, kind: 'row', a: ca?.amountPerPc ?? null, b: cb?.amountPerPc ?? null, diff: d(ca?.amountPerPc ?? null, cb?.amountPerPc ?? null) });

      // Labour: split the difference into the rate change and the quantity change —
      // only when the row is charged on something proportional (grams, pieces,
      // stones); a per-line charge has no meaningful rate per piece.
      const proportional = ['per g', 'per pc', 'per stone'].includes(row.basis ?? '');
      if (s.id === 'LABOUR' && proportional && ca && cb && ca.rate != null && cb.rate != null && ca.qtyPerPc != null && cb.qtyPerPc != null) {
        const unit = (row.basis ?? '').replace('per ', '/');
        const rateEffect = (cb.rate - ca.rate) * ca.qtyPerPc;
        const qtyEffect = (cb.qtyPerPc - ca.qtyPerPc) * cb.rate;
        if (Math.abs(rateEffect) >= 0.005) chips.push({ text: `${row.label} rate ${ca.rate.toFixed(2)} → ${cb.rate.toFixed(2)} ${unit}`, amount: rateEffect });
        if (Math.abs(qtyEffect) >= 0.005) {
          const what = row.basis === 'per g' ? 'Metal weight' : row.basis === 'per stone' ? 'Stone count' : 'Quantity';
          chips.push({ text: `${what} ${cb.qtyPerPc - ca.qtyPerPc > 0 ? '+' : ''}${(cb.qtyPerPc - ca.qtyPerPc).toFixed(3)} on ${row.label.toLowerCase()}`, amount: qtyEffect });
        }
      } else if (s.id === 'LABOUR') {
        const diff = d(ca?.amountPerPc ?? null, cb?.amountPerPc ?? null);
        if (diff && Math.abs(diff) >= 0.005) chips.push({ text: `${row.label}${!ca ? ' (new)' : !cb ? ' (dropped)' : ''}`, amount: diff });
      }
    }
    const [sa, sb] = s.subtotal;
    lines.push({ label: s.subtotalLabel.replace(' / pc', ''), kind: 'subtotal', a: sa, b: sb, diff: d(sa, sb) });
    const sd = d(sa, sb);
    if (s.id !== 'LABOUR' && sd && Math.abs(sd) >= 0.005) chips.push({ text: s.id === 'COMPONENT' ? (exMetal ? 'Component cost (excl. metal)' : 'Component cost') : 'Other charges', amount: sd });
  }
  const [ta, tb] = m.total;
  lines.push({ label: exMetal ? 'Total cost / pc (excl. metal)' : 'Total cost / pc', kind: 'total', a: ta, b: tb, diff: d(ta, tb) });
  return {
    cheaper: a,
    dearer: b,
    lines,
    chips: chips.sort((p, q) => Math.abs(q.amount) - Math.abs(p.amount)),
    difference: d(ta, tb),
    differencePct: ta != null && tb != null && ta > 0 ? pct(tb, ta) : null,
    incomplete: m.incomplete.some(Boolean),
  };
}
