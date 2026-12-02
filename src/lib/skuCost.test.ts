import { describe, expect, it } from 'vitest';
import {
  TROY_OZ_GRAMS,
  compareGroups,
  groupLines,
  intraFactory,
  labourBasis,
  normaliseMmSize,
  perGramRate,
  purityFraction,
  summariseSkus,
  type SkuLineRec,
} from '@/lib/skuCost';
import type { LineInfo } from '@/lib/labourComparisonData';

let nextId = 1;
function rec(o: {
  factoryId?: number;
  companyId?: number;
  invId?: number;
  invDt?: string;
  qty: number;
  grams?: number;
  lot?: string;
  labour?: { process: string; amount: number; qty?: number }[];
  charges?: { name: string; qty: number; amount: number }[];
  usd?: number | null;
  sku?: string;
  goldPerOz?: number;
}): SkuLineRec {
  const id = nextId++;
  const info = {
    invDetId: id,
    invId: o.invId ?? id,
    invNo: `INV-${o.invId ?? id}`,
    invDt: o.invDt ?? '2026-05-01',
    factoryId: o.factoryId ?? 1,
    factoryName: `F${o.factoryId ?? 1}`,
    jewNo: `J${id}`,
    skuNo: o.sku ?? 'NR1',
    metalType: 'GOLD',
  } as LineInfo;
  return {
    companyId: o.companyId ?? 5,
    company: `C${o.companyId ?? 5}`,
    info,
    line: {
      invDetId: id,
      qty: o.qty,
      productType: 'RING',
      currency: 'USD',
      metal: [{ commodity: 'GOLD', grams: o.grams ?? o.qty * 3, lotCode: o.lot ?? '14KW' }],
      labour: (o.labour ?? []).map((l) => ({ ...l })),
      stones: [],
    },
    key: (o.sku ?? 'NR1').replace(/-A$/, ''),
    usd: o.usd === undefined ? 1 : o.usd,
    purity: (o.lot ?? '14KW').startsWith('18') ? '18K' : '14K',
    extra: {
      exchangeRate: 1,
      category: null,
      subCategory: null,
      charges: (o.charges ?? []).map((c) => ({ ...c, basis: 'PCS', rate: c.qty ? c.amount / c.qty : 0 })),
      metalRates: { gold: o.goldPerOz ? o.goldPerOz / TROY_OZ_GRAMS : null, silver: null, platinum: null },
      stoneRates: new Map(),
    },
    chartByType: new Map(),
    chartInvoiced: 0,
    chartTotal: 0,
  };
}

describe('groupLines', () => {
  it('weights by quantity, not an average of averages', () => {
    // 100 pcs at 2.00/pc and 10 pcs at 4.00/pc → 240 / 110 = 2.1818, not (2 + 4) / 2 = 3.00.
    const g = groupLines('x', [rec({ qty: 100, labour: [{ process: 'Basic', amount: 200, qty: 100 }] }), rec({ qty: 10, labour: [{ process: 'Basic', amount: 40, qty: 10 }] })]);
    expect(g.qty).toBe(110);
    expect(g.labourPerPc).toBe(2.1818);
    expect(g.totalPerPc).toBe(2.1818);
  });

  it('rate = amount ÷ billing qty; components carry weight but no price', () => {
    const g = groupLines('x', [rec({ qty: 10, grams: 32.5, charges: [{ name: 'Rhodium', qty: 20, amount: 30 }] })]);
    const metal = g.rows.find((r) => r.section === 'COMPONENT')!;
    expect(metal.weightPerPc).toBe(3.25);
    expect(metal.amountPerPc).toBeNull();
    const rh = g.rows.find((r) => r.section === 'CHARGE')!;
    expect(rh.rate).toBe(1.5); // 30 ÷ 20, not 30 ÷ 10 pcs
    expect(rh.qtyPerPc).toBe(2);
    expect(rh.amountPerPc).toBe(3);
    expect(g.chargesPerPc).toBe(3);
  });

  it('a line with no USD rate shows no amounts rather than a guess', () => {
    const g = groupLines('x', [rec({ qty: 5, usd: null, labour: [{ process: 'Basic', amount: 50 }] })]);
    expect(g.labourPerPc).toBeNull();
    expect(g.totalPerPc).toBeNull();
  });
});

describe('component pricing', () => {
  it('gold: rate per troy ounce of fine gold × grams × karat/24', () => {
    expect(perGramRate(3110.35, 'OZ', 'gold')).toBeCloseTo(100, 2);
    expect(perGramRate(1, 'OZ', 'gold')).toBeNull(); // placeholder
    expect(perGramRate(0.46, 'OZ', 'gold')).toBeNull();
    expect(purityFraction('14KW')).toBeCloseTo(14 / 24);
    expect(purityFraction('S925')).toBe(0.925);
    // 10 pcs, 30 g of 14K at 3,110.35/oz → 30 × 14/24 × 100 = 1,750 → 175/pc.
    const g = groupLines('x', [rec({ qty: 10, grams: 30, goldPerOz: 3110.35, labour: [{ process: 'Basic', amount: 50, qty: 10 }] })]);
    const metal = g.rows.find((r) => r.type === 'Metal')!;
    expect(metal.amountPerPc).toBeCloseTo(175, 2);
    expect(metal.rate).toBeCloseTo(58.3333, 3); // per gram of 14K
    expect(g.componentComplete).toBe(true);
    expect(g.totalPerPc).toBeCloseTo(180, 2);
    expect(g.totalExMetalPerPc).toBeCloseTo(5, 4);
  });

  it('an unpriced metal makes the component cost incomplete', () => {
    const g = groupLines('x', [rec({ qty: 10, labour: [{ process: 'Basic', amount: 50 }] })]);
    expect(g.rows.find((r) => r.type === 'Metal')!.amountPerPc).toBeNull();
    expect(g.componentComplete).toBe(false);
  });

  it('reads what a labour row is charged on from its quantity', () => {
    const line = { pcs: 10, grams: 32.5, stonePcs: 240 };
    expect(labourBasis(32.5, line)).toBe('per g');
    expect(labourBasis(10, line)).toBe('per pc');
    expect(labourBasis(240, line)).toBe('per stone');
    expect(labourBasis(1, line)).toBe('per line');
    expect(labourBasis(null, line)).toBe('per line');
  });
});

describe('normaliseMmSize', () => {
  it('folds the ways one size is typed', () => {
    for (const s of ['5', '5.0', '5.00', '5x5', '5X5', '5 * 5']) expect(normaliseMmSize(s)).toBe('5');
    expect(normaliseMmSize('10*8')).toBe('10x8');
    expect(normaliseMmSize('1.10')).toBe('1.1');
    expect(normaliseMmSize('approx 2')).toBe('approx 2');
    expect(normaliseMmSize(' ')).toBeNull();
  });
});

describe('compareGroups', () => {
  it('flags a factory whose purity or metal weight differs', () => {
    const a = groupLines('a', [rec({ factoryId: 1, qty: 100, grams: 300 })]);
    const b = groupLines('b', [rec({ factoryId: 2, qty: 10, grams: 30, lot: '18KY' })]);
    const c = groupLines('c', [rec({ factoryId: 3, qty: 10, grams: 45 })]);
    const [ra, rb, rc] = compareGroups([a, b, c]);
    expect(ra.specDiffers).toEqual([]);
    expect(rb.specDiffers[0]).toContain('purity 18K');
    expect(rc.specDiffers[0]).toContain('4.500 g/pc');
  });
});

describe('summariseSkus / intraFactory', () => {
  const lines = [
    rec({ factoryId: 1, invId: 1, invDt: '2026-04-01', qty: 100, labour: [{ process: 'Basic', amount: 200 }] }),
    rec({ factoryId: 1, invId: 2, invDt: '2026-06-01', qty: 50, labour: [{ process: 'Basic', amount: 125 }] }),
    rec({ factoryId: 2, companyId: 10, invId: 3, qty: 20, sku: 'NR1-A', labour: [{ process: 'Basic', amount: 36 }] }),
    rec({ factoryId: 1, invId: 4, qty: 5, sku: 'ONLY1', labour: [{ process: 'Basic', amount: 5 }] }),
  ];

  it('-A clones are the same SKU; shared-only keeps SKUs at 2+ factories', () => {
    const all = summariseSkus(lines, { sharedOnly: false, variationOnly: false });
    expect(all.map((s) => s.key).sort()).toEqual(['NR1', 'ONLY1']);
    const shared = summariseSkus(lines, { sharedOnly: true, variationOnly: false });
    expect(shared.map((s) => s.key)).toEqual(['NR1']);
    expect(shared[0].skuNos).toEqual(['NR1', 'NR1-A']);
    expect(shared[0].variationPct).toBe(25); // 2.00 → 2.50 at factory 1
  });

  it('invoice stats: lowest, highest, weighted average, latest', () => {
    const t = intraFactory(lines, 'NR1', 1);
    expect(t.stats).toMatchObject({ lowest: 2, highest: 2.5, latest: 2.5, invoices: 2, qty: 150, differenceAmount: 0.5, differencePct: 25 });
    expect(t.stats.weightedAverage).toBe(2.1667); // 325 ÷ 150
    expect(t.invoices[0].items).toHaveLength(1);
  });
});

describe('pairDiff (two invoices)', () => {
  it('splits a labour difference into the rate change and the weight change', async () => {
    const { pairDiff } = await import('@/lib/skuMatrix');
    // Making charged per g: A 10 pcs × 3.24 g at 430/g; B 10 pcs × 3.27 g at 480/g.
    const a = groupLines('a', [rec({ invId: 1, qty: 10, grams: 32.4, labour: [{ process: 'Basic', amount: 32.4 * 430, qty: 32.4 }] })], { invNo: 'A' });
    const b = groupLines('b', [rec({ invId: 2, qty: 10, grams: 32.7, labour: [{ process: 'Basic', amount: 32.7 * 480, qty: 32.7 }] })], { invNo: 'B' });
    const p = pairDiff(b, a);
    expect(p.cheaper.invNo).toBe('A');
    expect(p.difference).toBeCloseTo(3.27 * 480 - 3.24 * 430, 2); // 176.40
    const rate = p.chips.find((c) => c.text.includes('rate'))!;
    const weight = p.chips.find((c) => c.text.startsWith('Metal weight'))!;
    expect(rate.text).toContain('430.00 → 480.00 /g');
    expect(rate.amount).toBeCloseTo(50 * 3.24, 2); // 162.00
    expect(weight.amount).toBeCloseTo(0.03 * 480, 2); // 14.40
    expect(rate.amount + weight.amount).toBeCloseTo(p.difference!, 2);
  });
});
