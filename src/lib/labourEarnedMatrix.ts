import type { LabourEarned } from '@/lib/labourEarned';

// The month matrix of the Labour Earned vs Chart dashboard, shared by the page
// and its Excel download so both show the same structure. Pure: server and browser.
//
// Company level: one column group per selected company. Factory level (one
// company): one group per factory of that company. Every month from `from` to
// `to` is a row; a cell with no invoice items is null ("no postings"), which is
// not the same as 0 (items invoiced, nothing comparable or a real zero).

export interface Pair {
  labour: number;
  chart: number;
}
export interface MatrixColumn {
  key: number; // company or factory id
  name: string;
  index: number; // stable colour index
}
export interface Matrix {
  level: 'company' | 'factory';
  months: string[]; // yyyy-mm
  columns: MatrixColumn[];
  cells: (Pair | null)[][]; // [month][column]
  rowTotals: (Pair | null)[];
  columnTotals: Pair[];
  grand: Pair;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    if (++m > 12) {
      m = 1;
      y++;
    }
    if (out.length > 240) break;
  }
  return out;
}

export function buildMatrix(data: Pick<LabourEarned, 'companies' | 'factories' | 'cells'>, company: number | null, from?: string | null, to?: string | null): Matrix {
  const level = company != null ? 'factory' : 'company';
  const columns: MatrixColumn[] =
    level === 'company'
      ? data.companies.map((c, index) => ({ key: c.id, name: c.name, index }))
      : data.factories.filter((f) => f.companyId === company).map((f, index) => ({ key: f.id, name: f.name, index }));
  const cells = data.cells.filter((c) => level === 'company' || c.companyId === company);
  const seen = cells.map((c) => c.month).sort();
  // from / to may be months (yyyy-mm) or dates (yyyy-mm-dd, a Custom range).
  const first = from?.slice(0, 7) || seen[0];
  const last = to?.slice(0, 7) || seen[seen.length - 1];
  const months = first && last ? monthsBetween(first, last) : [];
  const col = new Map(columns.map((c, i) => [c.key, i]));
  const row = new Map(months.map((m, i) => [m, i]));
  const grid: (Pair | null)[][] = months.map(() => columns.map(() => null));
  for (const c of cells) {
    const i = row.get(c.month);
    const j = col.get(level === 'company' ? c.companyId : c.factoryId);
    if (i == null || j == null) continue;
    const p = (grid[i][j] ??= { labour: 0, chart: 0 });
    p.labour += c.labour;
    p.chart += c.chart;
  }
  for (const r of grid) for (const p of r) if (p) Object.assign(p, { labour: r2(p.labour), chart: r2(p.chart) });
  const sum = (ps: (Pair | null)[]) => {
    const present = ps.filter((p): p is Pair => p != null);
    return present.length ? { labour: r2(present.reduce((s, p) => s + p.labour, 0)), chart: r2(present.reduce((s, p) => s + p.chart, 0)) } : null;
  };
  const rowTotals = grid.map(sum);
  const columnTotals = columns.map((_, j) => sum(grid.map((r) => r[j])) ?? { labour: 0, chart: 0 });
  const grand = sum(rowTotals) ?? { labour: 0, chart: 0 };
  return { level, months, columns, cells: grid, rowTotals, columnTotals, grand };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const monthLabel = (m: string) => {
  const [y, mm] = m.split('-').map(Number);
  return `${MONTHS[mm - 1]} ${y}`;
};

// A filter bound: "Apr 2026" for a month, "05-Apr-2026" for a date.
export const periodLabel = (s: string) => {
  if (s.length <= 7) return monthLabel(s);
  const [y, mm, dd] = s.split('-').map(Number);
  return `${String(dd).padStart(2, '0')}-${MONTHS[mm - 1]}-${y}`;
};
