import type { LineInput } from '@/lib/labourComparison';
import { isHardwareMetal } from '@/lib/labourComparison';
import type { LineInfo } from '@/lib/labourComparisonData';
import { LABOUR_TYPE, labourTypeOf } from '@/lib/labourTypes';
import { metalTypeLabel } from '@/lib/metalType';
import { purityOf, purityOfLot } from '@/lib/metalPurity';

// Per-piece cost groups of the SKU Wise Labour Comparison (rules in
// src/lib/skuComparison.ts). Pure — no database — so it can be tested and its
// types used in the browser.
//
// Components are priced where the ERP has a real value (agreed 2026-12-02):
// - metal: the invoice line's market rate (tbl_factory_invoice_det.gold_rate /
//   silver_rate / platinum_rate, per troy ounce of pure metal unless the uom
//   says grams) × grams × purity from the lot code (14K = 14/24, 925 = 92.5%);
// - stones: the component's cost price per uom1 unit (carat or piece).
// Missing or placeholder rates (0, 0.01, a gold rate of 1) leave the component
// unpriced: its amount shows as "—" and the group's component cost is
// "incomplete", which keeps it out of the lowest / highest total.

export type Section = 'COMPONENT' | 'LABOUR' | 'CHARGE';

export interface Extra {
  exchangeRate: number;
  category: string | null;
  subCategory: string | null;
  charges: { name: string; basis: string | null; qty: number; rate: number; amount: number }[];
  // Market metal rates of the line, per gram of pure metal, invoice currency; null = not usable.
  metalRates: { gold: number | null; silver: number | null; platinum: number | null };
  // Stone component cost per uom1 unit (carat / piece), invoice currency, by component id.
  stoneRates: Map<number, { rate: number; per: string }>;
}

export interface SkuLineRec {
  companyId: number;
  company: string;
  info: LineInfo;
  line: LineInput;
  key: string; // skuKey
  usd: number | null; // invoice currency → USD factor; null = unknown
  purity: string | null;
  extra: Extra;
  // Chart labour per labour type (compared parts only), and the line's compared totals.
  chartByType: Map<string, number>;
  chartInvoiced: number;
  chartTotal: number;
}

export interface CostRow {
  key: string;
  section: Section;
  type: string; // Metal / DIAMOND / COLOR STONE…, the labour type, or the charge name
  label: string; // code / description
  detail: string | null; // the lots / processes that make up the row
  basis: string | null; // per g / per ct / per pc / per stone / per line…
  unit: string | null; // g / ct for components
  weightPerPc: number | null;
  pcsPerPc: number | null;
  qtyPerPc: number | null; // labour / charge billing quantity per piece
  rate: number | null; // amount ÷ what it is charged on (USD)
  amountPerPc: number | null; // USD; null = not priced
  chartPerPc: number | null; // chart labour (USD) for this labour type
  complete: boolean; // every line of the row is priced
  // The sums behind the per-piece values, for "how was this calculated".
  sum: { pieces: number; weight: number; pcs: number; qty: number; amount: number; pricedBase: number; lines: number; invoices: number };
}

export interface CostGroup {
  id: string;
  companyId: number;
  company: string;
  factoryId: number;
  factory: string;
  invId: number | null;
  invNo: string | null;
  invDt: string | null; // the group's latest invoice date
  qty: number;
  lines: number;
  invoices: number;
  rows: CostRow[];
  componentPerPc: number | null; // priced components
  metalPerPc: number | null;
  componentComplete: boolean;
  labourPerPc: number | null;
  chargesPerPc: number | null;
  totalPerPc: number | null; // components + labour + other charges
  totalExMetalPerPc: number | null; // the same without the metal value
  chartPerPc: number | null; // chart labour of the compared part
  chartComparedLabourPerPc: number | null; // invoiced labour of that same part
  metalGramsPerPc: number;
  metalTypes: string[];
  purities: string[];
  productTypes: string[];
  currencies: string[];
  specDiffers: string[]; // why this group isn't like-for-like with the others (set by compareGroups)
}

// ---------- metal pricing ----------

export const TROY_OZ_GRAMS = 31.1034768;
// Rates below these (per ounce) are placeholders, not prices.
const MIN_PER_OZ = { gold: 100, silver: 5, platinum: 100 };

// A line's market rate → per gram of pure metal, or null when it isn't a real rate.
export function perGramRate(rate: number | null | undefined, uom: string | null | undefined, metal: keyof typeof MIN_PER_OZ): number | null {
  if (!rate || !Number.isFinite(rate) || rate <= 0) return null;
  const u = (uom ?? 'OZ').trim().toUpperCase();
  const perOz = u.startsWith('G') ? rate * TROY_OZ_GRAMS : rate;
  if (perOz < MIN_PER_OZ[metal]) return null;
  return u.startsWith('G') ? rate : rate / TROY_OZ_GRAMS;
}

// Fine-metal share of a lot: 14K → 14/24, 925 → 0.925, PT950 → 0.95.
export function purityFraction(lotCode: string | null | undefined): number | null {
  const p = purityOfLot(lotCode);
  if (!p) return null;
  if (p.endsWith('K')) return Number(p.slice(0, -1)) / 24;
  if (p.startsWith('PT')) return Number(p.slice(2)) / 1000;
  return Number(p) / 1000;
}

function metalKind(commodity: string): keyof typeof MIN_PER_OZ | null {
  const c = commodity.toUpperCase();
  if (c.includes('MODERN GOLD')) return null;
  if (c.includes('PLATINUM')) return 'platinum';
  if (c.includes('SILVER')) return 'silver';
  if (c.includes('GOLD')) return 'gold';
  return null;
}

// Value of one metal lot on a line, invoice currency; null = can't be priced.
export function metalValue(m: { commodity: string; grams: number; lotCode?: string }, rates: Extra['metalRates']): number | null {
  const kind = metalKind(m.commodity);
  const rate = kind ? rates[kind] : null;
  const fine = purityFraction(m.lotCode);
  if (rate == null || fine == null) return null;
  return m.grams * fine * rate;
}

// ---------- labour basis ----------

// What a labour row is charged on, read from its quantity: the line's metal
// grams (per g), its pieces (per pc), its stone pieces (per stone), or 1 for
// the whole line.
export function labourBasis(qty: number | null | undefined, line: { pcs: number; grams: number; stonePcs: number }): string {
  const near = (a: number, b: number) => b > 0 && Math.abs(a - b) / b < 0.02;
  if (qty == null || qty === 0) return 'per line';
  if (near(qty, line.grams) && !near(qty, line.pcs)) return 'per g';
  if (near(qty, line.pcs)) return 'per pc';
  if (near(qty, line.stonePcs)) return 'per stone';
  if (qty === 1) return 'per line';
  return 'per unit';
}

// MM sizes are typed many ways for one stone — "5", "5.0", "5.00", "5x5",
// "5X5", "5*5" — so the same stone would land on several rows. Numbers lose
// trailing zeros, separators become "x", and equal sides collapse ("5x5" → "5").
export function normaliseMmSize(mm: string | null | undefined): string | null {
  const raw = (mm ?? '').trim();
  if (!raw) return null;
  const parts = raw.toUpperCase().split(/\s*[X*×]\s*/);
  if (!parts.every((p) => /^\d+(\.\d+)?$/.test(p))) return raw;
  const nums = parts.map((p) => String(Number(p)));
  return nums.every((x) => x === nums[0]) ? nums[0] : nums.join('x');
}

// ---------- grouping ----------

interface Part {
  section: Section;
  type: string;
  label: string;
  unit: string | null;
  names: Set<string>;
  basis: Set<string>;
  weight: number;
  pcs: number;
  qty: number;
  hasQty: boolean;
  amount: number;
  pricedBase: number; // weight / pcs / qty of the priced part — the rate's denominator
  missing: boolean;
  lines: Set<number>;
  invoices: Set<number>;
}

const r = (n: number, d = 4) => {
  const f = 10 ** d;
  return Math.round(n * f) / f;
};

export function groupLines(id: string, recs: SkuLineRec[], head: Partial<CostGroup> = {}): CostGroup {
  const parts = new Map<string, Part>();
  const part = (key: string, init: Pick<Part, 'section' | 'type' | 'label' | 'unit'>) => {
    let p = parts.get(key);
    if (!p) {
      p = { ...init, names: new Set(), basis: new Set(), weight: 0, pcs: 0, qty: 0, hasQty: false, amount: 0, pricedBase: 0, missing: false, lines: new Set(), invoices: new Set() };
      parts.set(key, p);
    }
    return p;
  };
  const chartByType = new Map<string, number>();
  let qty = 0;
  let metalGrams = 0;
  let components = 0;
  let metal = 0;
  let componentsComplete = true;
  let labour = 0;
  let charges = 0;
  let chart = 0;
  let chartInvoiced = 0;
  let priced = true;
  const invoices = new Set<number>();
  const set = { metal: new Set<string>(), purity: new Set<string>(), product: new Set<string>(), currency: new Set<string>() };
  let latest = '';

  for (const x of recs) {
    const { line: l, info: i } = x;
    qty += l.qty;
    invoices.add(i.invId);
    if (i.invDt > latest) latest = i.invDt;
    set.metal.add(metalTypeLabel(i.metalType));
    if (x.purity) set.purity.add(x.purity);
    if (l.productType) set.product.add(l.productType);
    set.currency.add(l.currency);
    const usd = x.usd;
    if (usd == null) priced = false;
    const money = (v: number) => (usd == null ? 0 : v * usd);
    const touch = (p: Part) => {
      p.lines.add(l.invDetId);
      p.invoices.add(i.invId);
    };
    const lineGrams = l.metal.filter((m) => !isHardwareMetal(m.commodity)).reduce((s, m) => s + m.grams, 0);
    const stonePcs = l.stones.reduce((s, st) => s + st.pieces, 0);

    // Components.
    for (const m of l.metal) {
      const hardware = isHardwareMetal(m.commodity);
      if (!hardware) metalGrams += m.grams;
      const purity = purityOf([m.lotCode ?? '']);
      const label = [purity, m.commodity].filter(Boolean).join(' ');
      const p = part(`C|METAL|${label}`, { section: 'COMPONENT', type: 'Metal', label, unit: 'g' });
      touch(p);
      p.basis.add('per g');
      p.weight += m.grams;
      if (m.lotCode) p.names.add(m.lotCode);
      const v = metalValue(m, x.extra.metalRates);
      if (v != null && usd != null) {
        p.amount += v * usd;
        p.pricedBase += m.grams;
        components += v * usd;
        metal += v * usd;
      } else if (!hardware) {
        p.missing = true;
        componentsComplete = false;
      }
    }
    for (const s of l.stones) {
      const size = normaliseMmSize(s.mmSize);
      const label = [s.commodity, s.shape, size ? `${size} mm` : null].filter(Boolean).join(' · ');
      const p = part(`C|${s.commodityGroup}|${label}`, { section: 'COMPONENT', type: s.commodityGroup, label, unit: s.carats != null ? 'ct' : 'pcs' });
      touch(p);
      p.weight += s.carats ?? 0;
      p.pcs += s.pieces;
      if (s.lotCode) p.names.add(s.lotCode);
      const sr = x.extra.stoneRates.get(s.componentId);
      const base = sr?.per === 'PCS' ? s.pieces : (s.carats ?? 0);
      if (sr && usd != null && base > 0) {
        p.basis.add(sr.per === 'PCS' ? 'per pc' : 'per ct');
        p.amount += sr.rate * base * usd;
        p.pricedBase += base;
        components += sr.rate * base * usd;
      } else {
        p.basis.add('per ct');
        p.missing = true;
        componentsComplete = false;
      }
    }
    // Labour rows, by labour type; setting billed on the stones joins Stone setting.
    for (const lb of l.labour) {
      const t = labourTypeOf(lb.process);
      const p = part(`L|${t}`, { section: 'LABOUR', type: t, label: t, unit: null });
      touch(p);
      p.names.add(lb.process.trim());
      const basis = labourBasis(lb.qty, { pcs: l.qty, grams: lineGrams, stonePcs });
      p.basis.add(basis);
      if (basis === 'per g') p.weight += lb.qty ?? 0;
      p.amount += money(lb.amount);
      labour += money(lb.amount);
      if (lb.qty != null) {
        p.qty += lb.qty;
        p.pricedBase += lb.qty;
        p.hasQty = true;
      }
    }
    const onStones = l.stones.reduce((s, st) => s + st.settingAmount, 0);
    if (onStones) {
      const t = LABOUR_TYPE.SETTING;
      const p = part(`L|${t}`, { section: 'LABOUR', type: t, label: t, unit: null });
      touch(p);
      p.names.add('Setting on stones');
      p.basis.add('per stone');
      const pcs = l.stones.reduce((s, st) => s + (st.settingAmount ? st.pieces : 0), 0);
      p.amount += money(onStones);
      labour += money(onStones);
      p.qty += pcs;
      p.pricedBase += pcs;
      p.hasQty = true;
    }
    // Other charges.
    for (const c of x.extra.charges) {
      const p = part(`X|${c.name.toUpperCase()}`, { section: 'CHARGE', type: c.name, label: c.name, unit: null });
      touch(p);
      p.basis.add(c.basis ? c.basis.toLowerCase() : c.qty ? 'per unit' : 'fixed');
      p.amount += money(c.amount);
      charges += money(c.amount);
      p.qty += c.qty;
      p.pricedBase += c.qty;
      p.hasQty = true;
    }
    for (const [t, v] of Array.from(x.chartByType)) chartByType.set(t, (chartByType.get(t) ?? 0) + v);
    chart += x.chartTotal;
    chartInvoiced += x.chartInvoiced;
  }

  const per = (v: number) => (qty > 0 ? r(v / qty) : null);
  const order: Record<Section, number> = { COMPONENT: 0, LABOUR: 1, CHARGE: 2 };
  const rows: CostRow[] = Array.from(parts, ([key, p]) => {
    const isComp = p.section === 'COMPONENT';
    const anyPriced = p.pricedBase > 0 || (!isComp && priced);
    return {
      key,
      section: p.section,
      type: p.type,
      label: p.label,
      detail: p.names.size ? Array.from(p.names).sort().join(', ') : null,
      basis: p.basis.size ? Array.from(p.basis).join(', ') : null,
      unit: p.unit,
      weightPerPc: p.weight ? per(p.weight) : null,
      pcsPerPc: isComp && p.pcs ? per(p.pcs) : null,
      qtyPerPc: !isComp && p.hasQty ? per(p.qty) : null,
      rate: anyPriced && p.pricedBase > 0 && (isComp || priced) ? r(p.amount / p.pricedBase) : null,
      amountPerPc: isComp ? (p.pricedBase > 0 ? per(p.amount) : null) : priced ? per(p.amount) : null,
      chartPerPc: p.section === 'LABOUR' && chartByType.has(p.type) ? per(chartByType.get(p.type)!) : null,
      complete: !p.missing && (isComp || priced),
      sum: { pieces: r(qty, 3), weight: r(p.weight), pcs: r(p.pcs, 3), qty: r(p.qty, 4), amount: r(p.amount), pricedBase: r(p.pricedBase), lines: p.lines.size, invoices: p.invoices.size },
    };
  }).sort((a, b) => order[a.section] - order[b.section] || (a.type === 'Metal' ? -1 : b.type === 'Metal' ? 1 : 0) || a.type.localeCompare(b.type) || a.label.localeCompare(b.label));

  const componentPerPc = per(components);
  const labourPerPc = priced ? per(labour) : null;
  const chargesPerPc = priced ? per(charges) : null;
  return {
    id,
    companyId: recs[0]?.companyId ?? 0,
    company: recs[0]?.company ?? '',
    factoryId: recs[0]?.info.factoryId ?? 0,
    factory: recs[0]?.info.factoryName.trim() ?? '',
    invId: null,
    invNo: null,
    invDt: latest || null,
    qty: r(qty, 3),
    lines: recs.length,
    invoices: invoices.size,
    rows,
    componentPerPc,
    metalPerPc: per(metal),
    componentComplete: componentsComplete && priced,
    labourPerPc,
    chargesPerPc,
    totalPerPc: priced ? per(components + labour + charges) : null,
    totalExMetalPerPc: priced ? per(components - metal + labour + charges) : null,
    chartPerPc: chart > 0 ? per(chart) : null,
    chartComparedLabourPerPc: chart > 0 ? per(chartInvoiced) : null,
    metalGramsPerPc: per(metalGrams) ?? 0,
    metalTypes: Array.from(set.metal).sort(),
    purities: Array.from(set.purity).sort(),
    productTypes: Array.from(set.product).sort(),
    currencies: Array.from(set.currency).sort(),
    specDiffers: [],
    ...head,
  };
}

// The total a comparison uses: with or without the metal value.
export const totalOf = (g: Pick<CostGroup, 'totalPerPc' | 'totalExMetalPerPc'>, exMetal: boolean) => (exMetal ? g.totalExMetalPerPc : g.totalPerPc);

// Flags factories that aren't like-for-like with the reference (the one with
// the most pieces): different metal type, purity or product type, or metal
// weight per piece more than SPEC_WEIGHT_TOLERANCE away.
export const SPEC_WEIGHT_TOLERANCE = 0.15;
export function compareGroups(groups: CostGroup[]): CostGroup[] {
  if (groups.length < 2) return groups;
  const ref = groups.reduce((a, b) => (b.qty > a.qty ? b : a));
  const same = (a: string[], b: string[]) => a.join('|') === b.join('|');
  return groups.map((g) => {
    if (g === ref) return g;
    const why: string[] = [];
    if (!same(g.metalTypes, ref.metalTypes)) why.push(`metal ${g.metalTypes.join('/') || '—'} vs ${ref.metalTypes.join('/') || '—'}`);
    if (!same(g.purities, ref.purities)) why.push(`purity ${g.purities.join('/') || '—'} vs ${ref.purities.join('/') || '—'}`);
    if (!same(g.productTypes, ref.productTypes)) why.push(`product type ${g.productTypes.join('/') || '—'} vs ${ref.productTypes.join('/') || '—'}`);
    if (ref.metalGramsPerPc > 0 && Math.abs(g.metalGramsPerPc - ref.metalGramsPerPc) / ref.metalGramsPerPc > SPEC_WEIGHT_TOLERANCE) {
      why.push(`metal ${g.metalGramsPerPc.toFixed(3)} g/pc vs ${ref.metalGramsPerPc.toFixed(3)} g/pc`);
    }
    return { ...g, specDiffers: why };
  });
}

// ---------- the three views ----------

const byKey = <T, K>(xs: T[], key: (x: T) => K) => {
  const m = new Map<K, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
};

export const VARIATION_THRESHOLD_PCT = 5;

// Cost per piece of each invoice of one factory → (max − min) ÷ min, in %.
function variationPct(recs: SkuLineRec[], exMetal: boolean): number | null {
  const costs: number[] = [];
  for (const inv of Array.from(byKey(recs, (x) => x.info.invId).values())) {
    const t = totalOf(groupLines('', inv), exMetal);
    if (t != null && t > 0) costs.push(t);
  }
  if (costs.length < 2) return null;
  const min = Math.min(...costs);
  return r(((Math.max(...costs) - min) / min) * 100, 1);
}

export interface SkuSummary {
  key: string;
  skuNos: string[]; // as invoiced (with -A clones)
  productTypes: string[];
  categories: string[];
  metalTypes: string[];
  purities: string[];
  companies: number;
  factories: number;
  invoices: number;
  qty: number;
  minPerPc: number | null; // lowest / highest factory cost per piece
  maxPerPc: number | null;
  spreadPct: number | null; // (highest − lowest) ÷ lowest between factories
  variationPct: number | null; // the largest variation within one factory
  specDiffers: boolean;
  lastInvDt: string;
}

export interface SummaryOptions {
  sharedOnly: boolean;
  variationOnly: boolean;
  thresholdPct?: number;
  exMetal?: boolean;
}

export function summariseSkus(lines: SkuLineRec[], opts: SummaryOptions) {
  const threshold = opts.thresholdPct ?? VARIATION_THRESHOLD_PCT;
  const exMetal = !!opts.exMetal;
  const out: SkuSummary[] = [];
  for (const [key, recs] of Array.from(byKey(lines, (x) => x.key))) {
    const byFactory = byKey(recs, (x) => x.info.factoryId);
    if (opts.sharedOnly && byFactory.size < 2) continue;
    const groups = compareGroups(Array.from(byFactory, ([f, rs]) => groupLines(String(f), rs)));
    const costs = groups.map((g) => totalOf(g, exMetal)).filter((v): v is number => v != null);
    const variations = Array.from(byFactory.values()).map((rs) => variationPct(rs, exMetal)).filter((v): v is number => v != null);
    const variation = variations.length ? Math.max(...variations) : null;
    if (opts.variationOnly && !(variation != null && variation > threshold)) continue;
    const min = costs.length ? Math.min(...costs) : null;
    const max = costs.length ? Math.max(...costs) : null;
    const uniq = (xs: (string | null | undefined)[]) => Array.from(new Set(xs.filter((v): v is string => !!v))).sort();
    out.push({
      key,
      skuNos: uniq(recs.map((x) => x.info.skuNo?.trim())),
      productTypes: uniq(recs.map((x) => x.line.productType)),
      categories: uniq(recs.map((x) => x.extra.category)),
      metalTypes: uniq(recs.map((x) => metalTypeLabel(x.info.metalType))),
      purities: uniq(recs.map((x) => x.purity)),
      companies: new Set(recs.map((x) => x.companyId)).size,
      factories: byFactory.size,
      invoices: new Set(recs.map((x) => x.info.invId)).size,
      qty: r(recs.reduce((s, x) => s + x.line.qty, 0), 3),
      minPerPc: min,
      maxPerPc: max,
      spreadPct: min != null && max != null && min > 0 && costs.length > 1 ? r(((max - min) / min) * 100, 2) : null,
      variationPct: variation,
      specDiffers: groups.some((g) => g.specDiffers.length > 0),
      lastInvDt: recs.reduce((m, x) => (x.info.invDt > m ? x.info.invDt : m), ''),
    });
  }
  return out.sort((a, b) => b.factories - a.factories || b.qty - a.qty);
}

// Filter options from the loaded lines (only values that occur).
export function filterOptions(lines: SkuLineRec[]) {
  const uniq = (xs: (string | null | undefined)[]) => Array.from(new Set(xs.filter((v): v is string => !!v))).sort();
  return {
    categories: uniq(lines.map((x) => x.extra.category)),
    subCategories: uniq(lines.map((x) => x.extra.subCategory)),
    purities: uniq(lines.map((x) => x.purity)),
    currencies: uniq(lines.map((x) => x.line.currency)),
    componentTypes: uniq(lines.flatMap((x) => [...(x.line.metal.length ? ['Metal'] : []), ...x.line.stones.map((s) => s.commodityGroup)])),
    labourTypes: uniq(lines.flatMap((x) => [...x.line.labour.map((l) => labourTypeOf(l.process)), ...(x.line.stones.some((s) => s.settingAmount) ? [LABOUR_TYPE.SETTING] : [])])),
  };
}

// Tab 1: one group per factory.
export function interFactory(lines: SkuLineRec[], key: string) {
  const recs = lines.filter((x) => x.key === key);
  const groups = compareGroups(Array.from(byKey(recs, (x) => x.info.factoryId), ([f, rs]) => groupLines(`F${f}`, rs)));
  return groups.sort((a, b) => a.company.localeCompare(b.company) || a.factory.localeCompare(b.factory));
}

// Tab 2: one factory's invoices (newest first), each with its lines, and the summary figures.
export function intraFactory(lines: SkuLineRec[], key: string, factoryId: number, exMetal = false) {
  const recs = lines.filter((x) => x.key === key && x.info.factoryId === factoryId);
  const total = groupLines(`F${factoryId}`, recs);
  const invoices = Array.from(byKey(recs, (x) => x.info.invId), ([invId, rs]) => ({
    ...groupLines(`I${invId}`, rs, { invId, invNo: rs[0].info.invNo, invDt: rs[0].info.invDt }),
    items: rs.map((x) => ({
      ...groupLines(`L${x.line.invDetId}`, [x], { invId, invNo: x.info.invNo, invDt: x.info.invDt }),
      invDetId: x.line.invDetId,
      jewNo: x.info.jewNo,
      bagNo: x.info.bagNo,
      skuNo: x.info.skuNo,
    })),
  })).sort((a, b) => (b.invDt ?? '').localeCompare(a.invDt ?? '') || (b.invId ?? 0) - (a.invId ?? 0));
  const priced = invoices.filter((i) => totalOf(i, exMetal) != null);
  const pick = (better: (a: number, b: number) => boolean) => priced.reduce<(typeof invoices)[number] | null>((m, i) => (!m || better(totalOf(i, exMetal)!, totalOf(m, exMetal)!) ? i : m), null);
  const low = pick((a, b) => a < b);
  const high = pick((a, b) => a > b);
  const latest = invoices[0] ?? null; // newest first
  const ref = (i: (typeof invoices)[number] | null) => (i ? { invId: i.invId, invNo: i.invNo, invDt: i.invDt } : null);
  const lowV = low ? totalOf(low, exMetal) : null;
  const highV = high ? totalOf(high, exMetal) : null;
  return {
    total,
    invoices,
    stats: {
      lowest: lowV,
      highest: highV,
      weightedAverage: totalOf(total, exMetal),
      latest: latest ? totalOf(latest, exMetal) : null,
      differenceAmount: lowV != null && highV != null ? r(highV - lowV) : null,
      differencePct: lowV != null && highV != null && lowV > 0 ? r(((highV - lowV) / lowV) * 100, 2) : null,
      invoices: invoices.length,
      qty: total.qty,
    },
    refs: { lowest: ref(low), highest: ref(high), latest: ref(latest) },
  };
}
