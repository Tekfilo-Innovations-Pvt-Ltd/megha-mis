import erp from '@/lib/erp';
import { compareLine, type ComparisonOptions } from '@/lib/labourComparison';
import { loadComparisonLines } from '@/lib/labourComparisonData';
import type { PriceChart } from '@/lib/priceChart';
import { defaultChartFor, getPriceChart, listPriceCharts } from '@/lib/priceChartStore';
import { FALLBACK_SETTING_TYPE } from '@/lib/settingChoices';
import { getSettingChoices } from '@/lib/settingChoicesStore';
import { metalTypeLabel, type MetalType } from '@/lib/metalType';
import { createSwrCache } from '@/lib/swrCache';

// The Dashboard: Labour Earned vs Chart Calculated (2026-12-02).
//
// Across every company the user may access (not the sidebar company): labour
// earned on factory invoice items against the labour the factory price chart
// gives for the same items, by invoice month. Drill-down: Company → Factory →
// Invoice → Item.
//
// Definitions (same as the Labour vs Chart report and the Dashboard):
// - Labour Earned = invoice labour that has a chart counterpart (invoicedCompared)
//   on comparable items. Labour the chart can't price (silver, other currency,
//   processes not in the chart) is left out of both sides and reported as
//   `uncompared`, so both amounts cover the same items and charges.
// - Chart Calculated = the chart labour for those charges (chartTotal).
// - Each company uses its own default chart, setting type choices and stone
//   corrections — exactly what its Labour vs Chart report uses.
// - Month = invoice date. Deleted invoices / lines (is_deleted) are left out.
//
// Every level is a sum of the same per-item results, so the levels reconcile;
// rounding happens only on the way out.

export interface EarnedFilter {
  companyIds: number[]; // already checked against the user's companies
  from?: string; // yyyy-mm-dd
  to?: string;
  factoryIds?: number[]; // empty / absent = all
  metalType?: MetalType;
}

export interface CompanyRef {
  id: number;
  name: string;
}

export interface CompanyContext {
  chart: PriceChart;
  options: ComparisonOptions;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

// The comparison a company's own reports use when nothing is picked.
export async function companyContext(companyId: number): Promise<CompanyContext | null> {
  const summary = defaultChartFor(await listPriceCharts(), companyId);
  const chart = summary ? await getPriceChart(summary.code) : null;
  if (!chart) return null;
  const saved = await getSettingChoices(companyId, chart.code);
  const known = (t: string | null | undefined): t is string => !!t && chart.settingChart.settingTypes.some((x) => x.code === t);
  return {
    chart,
    options: {
      defaultSettingType: known(saved?.defaultSettingType) ? saved!.defaultSettingType! : FALLBACK_SETTING_TYPE,
      tolerancePct: 5,
      settingTypeChoices: saved?.choices,
    },
  };
}

export interface EarnedItem {
  companyId: number;
  factoryId: number;
  factoryName: string;
  invId: number;
  invNo: string;
  invDt: string;
  month: string; // yyyy-mm
  invDetId: number;
  jewNo: string;
  skuNo: string | null;
  bagNo: string | null;
  productType: string | null;
  metalType: string;
  qty: number;
  compared: boolean; // has a chart amount
  labour: number; // Labour Earned (compared)
  chart: number; // Chart Calculated
  totalLabour: number; // all labour on the item, compared or not
}

// One company's items for a period, compared — cached like the SKU report's
// base (src/lib/swrCache.ts): fresh 5 minutes, then served at once while it
// reloads in the background, for up to an hour. Factory and metal type are
// applied in memory, so changing them never goes back to the ERP.
interface CompanyItems {
  items: (EarnedItem & { metalTypeCode: MetalType })[];
  currency: string;
  chartName: string;
}
const itemsCache = createSwrCache<CompanyItems | null>({ freshMs: 5 * 60 * 1000, staleMs: 60 * 60 * 1000, max: 24 });

async function loadCompanyItems(companyId: number, from?: string, to?: string, invId?: number): Promise<CompanyItems | null> {
  const [ctx, { info, lines }] = await Promise.all([companyContext(companyId), loadComparisonLines({ companyId, from, to, invId })]);
  if (!ctx) return null;
  const items = lines.map((l) => {
    const i = info.get(l.invDetId)!;
    const c = compareLine(l, ctx.chart, ctx.options);
    const compared = c.status !== 'NOT_COMPARABLE';
    return {
      companyId,
      factoryId: i.factoryId,
      factoryName: i.factoryName.trim(),
      invId: i.invId,
      invNo: i.invNo,
      invDt: i.invDt,
      month: i.invDt.slice(0, 7),
      invDetId: l.invDetId,
      jewNo: i.jewNo,
      skuNo: i.skuNo,
      bagNo: i.bagNo,
      productType: l.productType,
      metalType: metalTypeLabel(i.metalType),
      metalTypeCode: i.metalType,
      qty: l.qty,
      compared,
      labour: compared ? c.invoicedCompared : 0,
      chart: compared ? c.chartTotal : 0,
      totalLabour: l.labour.reduce((s, x) => s + x.amount, 0) + l.stones.reduce((s, x) => s + x.settingAmount, 0),
    };
  });
  return { items, currency: ctx.chart.currency, chartName: ctx.chart.name };
}

// Every item of the filter, compared — all companies at once.
async function earnedItems(
  filter: EarnedFilter & { invId?: number },
  force = false,
): Promise<{ items: EarnedItem[]; currencies: Map<number, string>; charts: Map<number, string>; loadedAt: number }> {
  const factoryIds = filter.factoryIds?.length ? new Set(filter.factoryIds) : null;
  const loaded = await Promise.all(
    filter.companyIds.map(async (companyId) =>
      filter.invId
        ? { companyId, value: await loadCompanyItems(companyId, undefined, undefined, filter.invId), loadedAt: Date.now() } // one invoice: small, not cached
        : { companyId, ...(await itemsCache.get(`${companyId}|${filter.from ?? ''}|${filter.to ?? ''}`, () => loadCompanyItems(companyId, filter.from, filter.to), force)) },
    ),
  );
  const items: EarnedItem[] = [];
  const currencies = new Map<number, string>();
  const charts = new Map<number, string>();
  for (const { companyId, value } of loaded) {
    if (!value) continue;
    currencies.set(companyId, value.currency);
    charts.set(companyId, value.chartName);
    for (const x of value.items) {
      if (factoryIds && !factoryIds.has(x.factoryId)) continue;
      if (filter.metalType && x.metalTypeCode !== filter.metalType) continue;
      items.push(x);
    }
  }
  return { items, currencies, charts, loadedAt: Math.min(...loaded.map((l) => l.loadedAt), Date.now()) };
}

// Factories that have invoices in these companies — the Factory filter's options.
export async function listFactories(companyIds: number[]): Promise<{ id: number; name: string; companyId: number }[]> {
  if (companyIds.length === 0) return [];
  return erp.$queryRaw<{ id: number; name: string; companyId: number }[]>`
    SELECT DISTINCT f.factory_id AS id, trim(f.factory_name) AS name, m.company_id AS "companyId"
      FROM tbl_factory_invoice_main m
      JOIN tbl_factory f ON f.factory_id = m.factory_id
     WHERE m.company_id = ANY(${companyIds}::int[]) AND m.is_deleted = 0
     ORDER BY 2`;
}

// The month × factory grid every chart, panel and matrix total is built from.
// A cell exists when the factory has invoice items that month (even if none
// could be compared — that shows as 0, a month with no cell as "no postings").
export async function buildLabourEarned(filter: EarnedFilter, companies: CompanyRef[], force = false) {
  const { items, currencies, charts, loadedAt } = await earnedItems(filter, force);
  const cells = new Map<string, { month: string; companyId: number; factoryId: number; items: number; compared: number; labour: number; chart: number }>();
  const factories = new Map<number, { id: number; name: string; companyId: number }>();
  let totalLabour = 0;
  for (const x of items) {
    const key = `${x.month}|${x.factoryId}`;
    const c = cells.get(key) ?? { month: x.month, companyId: x.companyId, factoryId: x.factoryId, items: 0, compared: 0, labour: 0, chart: 0 };
    c.items++;
    if (x.compared) c.compared++;
    c.labour += x.labour;
    c.chart += x.chart;
    cells.set(key, c);
    if (!factories.has(x.factoryId)) factories.set(x.factoryId, { id: x.factoryId, name: x.factoryName, companyId: x.companyId });
    totalLabour += x.totalLabour;
  }
  const grid = Array.from(cells.values()).map((c) => ({ ...c, labour: r2(c.labour), chart: r2(c.chart) }));
  const labour = items.reduce((s, x) => s + x.labour, 0);
  const chart = items.reduce((s, x) => s + x.chart, 0);
  return {
    loadedAt, // "data as of" (ms)
    companies: companies
      .filter((c) => filter.companyIds.includes(c.id))
      .map((c) => ({ ...c, currency: currencies.get(c.id) ?? null, chartName: charts.get(c.id) ?? null })),
    factories: Array.from(factories.values()).sort((a, b) => a.name.localeCompare(b.name)),
    currencies: Array.from(new Set(currencies.values())).sort(),
    cells: grid.sort((a, b) => a.month.localeCompare(b.month) || a.factoryId - b.factoryId),
    totals: {
      items: items.length,
      comparedItems: items.filter((x) => x.compared).length,
      labour: r2(labour),
      chart: r2(chart),
      // Invoice labour the chart can't price — in neither amount above.
      uncompared: r2(totalLabour - labour),
    },
  };
}

export type LabourEarned = Awaited<ReturnType<typeof buildLabourEarned>>;

// Level 3: the invoices of one factory (optionally one month).
export async function listEarnedInvoices(filter: EarnedFilter & { factoryId: number; month?: string }) {
  const { items } = await earnedItems({ ...filter, factoryIds: [filter.factoryId] });
  const byInv = new Map<number, { invId: number; invNo: string; invDt: string; companyId: number; items: number; compared: number; labour: number; chart: number }>();
  for (const x of items) {
    if (filter.month && x.month !== filter.month) continue;
    const v = byInv.get(x.invId) ?? { invId: x.invId, invNo: x.invNo, invDt: x.invDt, companyId: x.companyId, items: 0, compared: 0, labour: 0, chart: 0 };
    v.items++;
    if (x.compared) v.compared++;
    v.labour += x.labour;
    v.chart += x.chart;
    byInv.set(x.invId, v);
  }
  return Array.from(byInv.values())
    .map((v) => ({ ...v, labour: r2(v.labour), chart: r2(v.chart) }))
    .sort((a, b) => b.invDt.localeCompare(a.invDt) || b.invId - a.invId);
}

// Level 4: the items of one invoice.
export async function listEarnedItems(companyId: number, invId: number, metalType?: MetalType) {
  const { items } = await earnedItems({ companyIds: [companyId], invId, metalType });
  return items.map((x) => ({ ...x, labour: r2(x.labour), chart: r2(x.chart), totalLabour: r2(x.totalLabour) }));
}
