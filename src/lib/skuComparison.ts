import erp from '@/lib/erp';
import { compareLine, isComparedCharge, isComparedSetting, type LineInput } from '@/lib/labourComparison';
import { loadComparisonLines, type LineInfo } from '@/lib/labourComparisonData';
import { companyContext, type CompanyRef } from '@/lib/labourEarned';
import { LABOUR_TYPE, labourTypeOf } from '@/lib/labourTypes';
import type { MetalType } from '@/lib/metalType';
import { skuKey } from '@/lib/skuBase';
import { toUsd } from '@/lib/skuComparisonCurrency';
import { createSwrCache } from '@/lib/swrCache';
import { purityOf } from '@/lib/metalPurity';
import { perGramRate, type Extra, type SkuLineRec } from '@/lib/skuCost';

export * from '@/lib/skuCost';

// Reports → SKU Wise Labour Comparison (approved 2026-12-02).
//
// The same SKU across companies / factories (Inter-Factory) and across one
// factory's invoices (Intra-Factory), every figure per finished piece.
//
// Rules (agreed with the user):
// - Same SKU = same SKU number, ignoring case, AAA's "-A" clones counted as the
//   RTPHK SKU (src/lib/skuBase.ts). A factory whose metal type, purity, product
//   type or metal weight differs from the others is flagged "spec differs" and
//   is never marked cheapest.
// - Components (metal, stones) are mostly the company's own material issued to
//   the factory, so they are compared on weight and pieces only. The price
//   compared is labour + other charges ("cost per piece").
// - Per piece = total ÷ total pieces, over every line in the group — a
//   quantity-weighted average, never an average of averages. Rates are total
//   amount ÷ total of what is charged on (the labour row's qty, the charge's
//   pcs), never rate ÷ pieces.
// - Money in USD: invoice currency converted at the invoice's own exchange rate
//   (src/lib/skuComparisonCurrency.ts); the original values stay in the line
//   drill-down. Chart labour is the factory price chart's (USD).
// - Deleted invoices / lines are left out (as everywhere in MIS); lines with no
//   quantity are left out and counted.
// - Setting labour is counted once (labour table rows, else the amount on the
//   stones — src/lib/labourComparisonData.ts).

export interface SkuFilter {
  companyIds: number[];
  from?: string; // yyyy-mm-dd
  to?: string;
  factoryIds?: number[];
  sku?: string; // part of the SKU number
  categories?: string[]; // tbl_sku.category
  subCategories?: string[]; // tbl_sku.sub_category
  metalTypes?: MetalType[];
  purities?: string[]; // 14K, 18K, 925…
  currencies?: string[]; // invoice currency
  jobCategory?: string; // default Normal — repairs aren't a production price
}

// ---------- loading ----------

// Charges, metal rates and stone prices of every line of a company in a period,
// in three queries filtered like the line load itself (company, dates) — run
// alongside it, rather than afterwards with thousands of line ids.
async function loadExtras(companyId: number, from: string | undefined, to: string | undefined): Promise<Map<number, Extra>> {
  const params: unknown[] = [companyId];
  const where = ['m.company_id = $1', 'm.is_deleted = 0', 'd.is_deleted = 0'];
  if (from) where.push(`m.inv_dt >= $${params.push(from)}::date`);
  if (to) where.push(`m.inv_dt <= $${params.push(to)}::date`);
  const scope = `FROM tbl_factory_invoice_det d JOIN tbl_factory_invoice_main m ON m.inv_id = d.inv_id`;
  const W = where.join(' AND ');
  const [heads, charges, stones] = await Promise.all([
    erp.$queryRawUnsafe<
      {
        inv_det_id: number;
        exchange_rate: number;
        category: string | null;
        sub_category: string | null;
        gold_rate: number;
        gold_uom: string | null;
        silver_rate: number;
        silver_uom: string | null;
        pt_rate: number;
        pt_uom: string | null;
      }[]
    >(
      `SELECT d.inv_det_id, m.exchange_rate::float8 AS exchange_rate,
              nullif(trim(s.category), '') AS category, nullif(trim(s.sub_category), '') AS sub_category,
              d.gold_rate::float8 AS gold_rate, d.gold_uom, d.silver_rate::float8 AS silver_rate, d.silver_uom,
              greatest(d.pt_rate, d.platinum_rate)::float8 AS pt_rate, coalesce(d.pt_uom, d.platinum_uom) AS pt_uom
         ${scope}
         JOIN tbl_jewellery j ON j.jew_id = d.jew_id
         LEFT JOIN tbl_sku s ON s.sku_id = j.sku_id
        WHERE ${W}`,
      ...params,
    ),
    erp.$queryRawUnsafe<{ inv_det_id: number; name: string; basis: string | null; qty: number; rate: number; amount: number }[]>(
      `SELECT c.inv_det_id, coalesce(nullif(trim(c.charge_name), ''), 'Charge ' || c.charge_id) AS name,
              nullif(trim(c.charge_type), '') AS basis, c.charge_pcs::float8 AS qty, c.charge_rate::float8 AS rate, c.charge_amt::float8 AS amount
         FROM tbl_factory_invoice_chgs c
        WHERE c.is_deleted = 0 AND c.charge_amt <> 0 AND c.inv_det_id IN (SELECT d.inv_det_id ${scope} WHERE ${W})
        ORDER BY c.inv_det_id, c.sort_seq, c.map_id`,
      ...params,
    ),
    // Stone cost per uom1 unit: the cost price, else the actual rate; 0.01 and
    // below are placeholders, not prices (common at RTPHK / ADGPHK, 2026-12-02).
    erp.$queryRawUnsafe<{ inv_det_id: number; component_id: number; rate: number; per: string }[]>(
      `SELECT c.inv_det_id, c.component_id,
              (CASE WHEN c.cost_price > 0.01 THEN c.cost_price ELSE c.actual_rate END)::float8 AS rate, upper(trim(c.uom1)) AS per
         FROM tbl_factory_invoice_component c
         JOIN tbl_lot l ON l.lot_id = c.lot_id
        WHERE c.is_deleted = 0 AND l.lot_type = 'STONE' AND (c.cost_price > 0.01 OR c.actual_rate > 0.01)
          AND c.inv_det_id IN (SELECT d.inv_det_id ${scope} WHERE ${W})`,
      ...params,
    ),
  ]);
  const out = new Map<number, Extra>();
  for (const h of heads) {
    out.set(h.inv_det_id, {
      exchangeRate: h.exchange_rate,
      category: h.category,
      subCategory: h.sub_category,
      charges: [],
      metalRates: {
        gold: perGramRate(h.gold_rate, h.gold_uom, 'gold'),
        silver: perGramRate(h.silver_rate, h.silver_uom, 'silver'),
        platinum: perGramRate(h.pt_rate, h.pt_uom, 'platinum'),
      },
      stoneRates: new Map(),
    });
  }
  for (const c of charges) out.get(c.inv_det_id)?.charges.push({ name: c.name.trim(), basis: c.basis, qty: c.qty, rate: c.rate, amount: c.amount });
  for (const st of stones) out.get(st.inv_det_id)?.stoneRates.set(st.component_id, { rate: st.rate, per: st.per === 'PCS' ? 'PCS' : 'CT' });
  return out;
}

// ---------- the per-company base, cached ----------
//
// What a company's lines need for the report — loaded once per company, period
// and job category, and kept (src/lib/swrCache.ts): fresh 5 minutes, then
// served at once while it reloads in the background, for up to an hour. Every
// other filter (factory, SKU, metal, purity, currency, category) is applied in
// memory, so changing it never goes back to the ERP.

interface CompanyBase {
  recs: SkuLineRec[]; // every line with a SKU and a quantity
  zeroQty: number; // lines with a SKU but no quantity
}
const baseCache = createSwrCache<CompanyBase>({ freshMs: 5 * 60 * 1000, staleMs: 60 * 60 * 1000, max: 24 });

async function loadCompanyBase(companyId: number, company: string, from: string | undefined, to: string | undefined, jobCategory: string): Promise<CompanyBase> {
  // Lines (+ metal, labour, stones), extras and the company's chart settings, all at once.
  const [ctx, { info, lines: raw }, extras] = await Promise.all([
    companyContext(companyId),
    loadComparisonLines({ companyId, from, to, jobCategory }),
    loadExtras(companyId, from, to),
  ]);
  const recs: SkuLineRec[] = [];
  let zeroQty = 0;
  for (const l of raw) {
    const i = info.get(l.invDetId)!;
    if (!i.skuNo) continue;
    if (l.qty <= 0) {
      zeroQty++;
      continue;
    }
    const extra: Extra = extras.get(l.invDetId) ?? { exchangeRate: 0, category: null, subCategory: null, charges: [], metalRates: { gold: null, silver: null, platinum: null }, stoneRates: new Map() };
    // tbl_sku.category is almost never filled in (117 of ~18,000 lines, 2026-12-02):
    // the product type (RING, EARRING…) stands in for it.
    extra.category ??= l.productType;
    const chartByType = new Map<string, number>();
    let chartInvoiced = 0;
    let chartTotal = 0;
    if (ctx) {
      const c = compareLine(l, ctx.chart, ctx.options);
      if (c.status !== 'NOT_COMPARABLE') {
        chartInvoiced = c.invoicedCompared;
        chartTotal = c.chartTotal;
        for (const ch of c.metal.charges.filter(isComparedCharge)) {
          const t = LABOUR_TYPE[ch.labourClass];
          chartByType.set(t, (chartByType.get(t) ?? 0) + ch.chartAmount!);
        }
        if (isComparedSetting(c.setting)) chartByType.set(LABOUR_TYPE.SETTING, (chartByType.get(LABOUR_TYPE.SETTING) ?? 0) + c.setting.chartAmount);
        for (const x of c.combined) {
          if (x.chartAmount == null || x.chartAmount <= 0) continue;
          const t = labourTypeOf(x.process);
          chartByType.set(t, (chartByType.get(t) ?? 0) + x.chartAmount);
        }
      }
    }
    recs.push({
      companyId,
      company,
      info: i,
      line: l,
      key: skuKey(i.skuNo),
      usd: toUsd(l.currency, extra.exchangeRate),
      purity: purityOf(l.metal.map((m) => m.lotCode ?? '')),
      extra,
      chartByType,
      chartInvoiced,
      chartTotal,
    });
  }
  return { recs, zeroQty };
}

// Every invoice line with a SKU in the filter, with what the report needs.
// `zeroQty` counts lines left out for having no quantity; `loadedAt` is the
// oldest company load used ("data as of"). `force` reloads from the ERP.
export async function loadSkuLines(
  filter: SkuFilter,
  companies: CompanyRef[],
  force = false,
): Promise<{ lines: SkuLineRec[]; zeroQty: number; unknownCurrency: number; loadedAt: number }> {
  const jobCategory = filter.jobCategory ?? 'Normal';
  const bases = await Promise.all(
    filter.companyIds.map((id) => {
      const name = companies.find((c) => c.id === id)?.name ?? String(id);
      return baseCache.get(`${id}|${filter.from ?? ''}|${filter.to ?? ''}|${jobCategory}`, () => loadCompanyBase(id, name, filter.from, filter.to, jobCategory), force);
    }),
  );
  const factoryIds = filter.factoryIds?.length ? new Set(filter.factoryIds) : null;
  const skuPart = filter.sku?.trim().toUpperCase() || null;
  const has = <T>(list: T[] | undefined, v: T) => !list?.length || list.includes(v);
  const lines: SkuLineRec[] = [];
  let unknownCurrency = 0;
  for (const { value } of bases) {
    for (const x of value.recs) {
      if (factoryIds && !factoryIds.has(x.info.factoryId)) continue;
      if (skuPart && !x.key.includes(skuPart)) continue;
      if (!has(filter.metalTypes, x.info.metalType)) continue;
      if (!has(filter.currencies, x.line.currency)) continue;
      if (!has(filter.categories, x.extra.category ?? '')) continue;
      if (!has(filter.subCategories, x.extra.subCategory ?? '')) continue;
      if (!has(filter.purities, x.purity ?? '')) continue;
      if (x.usd == null) unknownCurrency++;
      lines.push(x);
    }
  }
  return {
    lines,
    zeroQty: bases.reduce((s, b) => s + b.value.zeroQty, 0),
    unknownCurrency,
    loadedAt: Math.min(...bases.map((b) => b.loadedAt), Date.now()),
  };
}

// The raw rows of one invoice line, as in the ERP — the drill-down's last level.
export async function lineDetail(invDetId: number, companyIds: number[]) {
  const [head] = await erp.$queryRaw<
    { inv_det_id: number; inv_no: string; inv_dt: Date; company_id: number; factory: string; currency: string; exchange_rate: number; qty: number; gross_wt: number | null; jew_no: string; sku_no: string | null }[]
  >`
    SELECT d.inv_det_id, m.inv_type || '-' || m.inv_no AS inv_no, m.inv_dt, m.company_id, trim(f.factory_name) AS factory, m.currency,
           m.exchange_rate::float8 AS exchange_rate, d.inv_qty::float8 AS qty,
           coalesce(nullif(d.physical_gross_wt, 0), nullif(d.gross_wt, 0))::float8 AS gross_wt,
           concat(j.jew_type, j.jew_no) AS jew_no, s.sku_no
      FROM tbl_factory_invoice_det d
      JOIN tbl_factory_invoice_main m ON m.inv_id = d.inv_id
      JOIN tbl_factory f ON f.factory_id = m.factory_id
      JOIN tbl_jewellery j ON j.jew_id = d.jew_id
      LEFT JOIN tbl_sku s ON s.sku_id = j.sku_id
     WHERE d.inv_det_id = ${invDetId} AND d.is_deleted = 0 AND m.is_deleted = 0`;
  if (!head || !companyIds.includes(head.company_id)) return null;
  const [components, labour, charges] = await Promise.all([
    erp.$queryRaw<Record<string, unknown>[]>`
      SELECT l.lot_type AS type, l.lot_code AS lot, trim(co.commodity_name) AS commodity, trim(sh.shape_name) AS shape, nullif(trim(c.mm_size), '') AS mm_size,
             c.consumed_qty1::float8 AS qty1, c.uom1, c.consumed_qty2::float8 AS qty2, c.uom2,
             c.setting_amount::float8 AS setting_amount, c.input_currency, c.input_rate::float8 AS input_rate
        FROM tbl_factory_invoice_component c
        JOIN tbl_lot l ON l.lot_id = c.lot_id
        JOIN tbl_commodity co ON co.commodity_id = l.commodity_id
        LEFT JOIN tbl_shape sh ON sh.shape_id = coalesce(c.shape_id, l.shape_id)
       WHERE c.inv_det_id = ${invDetId} AND c.is_deleted = 0
       ORDER BY l.lot_type, c.component_id`,
    erp.$queryRaw<Record<string, unknown>[]>`
      SELECT trim(p.process_name) AS process, nullif(trim(x.description), '') AS description, x.qty::float8 AS qty, x.rate::float8 AS rate, x.amount::float8 AS amount,
             x.input_currency, x.input_rate::float8 AS input_rate, x.input_amount::float8 AS input_amount
        FROM tbl_factory_invoice_labour x JOIN tbl_process p ON p.process_id = x.process_id
       WHERE x.inv_det_id = ${invDetId} AND x.is_deleted = 0
       ORDER BY x.sort_seq, x.factory_invoice_labour_id`,
    erp.$queryRaw<Record<string, unknown>[]>`
      SELECT coalesce(nullif(trim(c.charge_name), ''), 'Charge ' || c.charge_id) AS name, c.charge_type AS basis, c.charge_pcs::float8 AS qty,
             c.charge_rate::float8 AS rate, c.charge_amt::float8 AS amount, c.input_currency, c.input_rate::float8 AS input_rate, c.input_amount::float8 AS input_amount
        FROM tbl_factory_invoice_chgs c
       WHERE c.inv_det_id = ${invDetId} AND c.is_deleted = 0
       ORDER BY c.sort_seq, c.map_id`,
  ]);
  return {
    head: { ...head, inv_dt: head.inv_dt.toISOString().slice(0, 10), usd: toUsd(head.currency, head.exchange_rate) },
    components,
    labour,
    charges,
  };
}
