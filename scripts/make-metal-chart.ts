// Makes a price chart for another metal from an existing one by scaling its
// labour rates — e.g. a Silver chart at 50% of the Wilson Gold chart:
//
//   npx tsx scripts/make-metal-chart.ts                        # w8-gold-2018-12-01 → w8-silver-2018-12-01, metal labour × 0.5
//   npx tsx scripts/make-metal-chart.ts --factor 0.6           # 60% instead
//   npx tsx scripts/make-metal-chart.ts --include-setting      # stone setting rates × factor too (default: kept as gold)
//   npx tsx scripts/make-metal-chart.ts --dry-run              # show what would change, write nothing
//   options: --from <chart code>  --metal SILVER  --code <new chart code>  --force (replace an existing chart)
//
// What is scaled: every metal labour rate (basic, wax-to-gold, J-back, cover
// back, soldering, rhodium, plating, two tone, laser stamping) and the laser
// stamping price per piece. What is kept: weight ranges, product types, model
// making (CAD) ranges, gold loss / alloy (not used for the comparison) and —
// unless --include-setting — the stone setting rates, since setting a stone is
// the same work in any metal.
//
// The new chart lists no companies under defaultFor, so it never becomes a
// company's default chart (src/lib/priceChartStore.ts prefers the gold chart);
// pick it in the Labour vs Chart report's Chart dropdown. Writes to
// data/price-charts/ (or $PRICE_CHART_DIR); an existing chart is backed up first.

import { getPriceChart, priceChartSchema, replacePriceChart, CHART_CODE } from '../src/lib/priceChartStore';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);
const round4 = (n: number) => Math.round(n * 10000) / 10000;

async function main() {
  const fromCode = arg('from') ?? 'w8-gold-2018-12-01';
  const metal = (arg('metal') ?? 'SILVER').toUpperCase();
  const factor = Number(arg('factor') ?? 0.5);
  const includeSetting = flag('include-setting');
  const dryRun = flag('dry-run');

  if (!Number.isFinite(factor) || factor <= 0 || factor > 10) throw new Error(`--factor must be a number like 0.5 (got ${arg('factor')})`);
  const source = await getPriceChart(fromCode);
  if (!source) throw new Error(`Chart "${fromCode}" not found in data/price-charts`);
  const from = source.metal.toUpperCase();
  if (from === metal) throw new Error(`"${fromCode}" is already a ${metal} chart`);

  const code = arg('code') ?? fromCode.toLowerCase().replace(from.toLowerCase(), metal.toLowerCase());
  if (code === fromCode || !CHART_CODE.test(code)) throw new Error(`Give a new chart code with --code (got "${code}")`);
  if (!flag('force') && (await getPriceChart(code))) throw new Error(`Chart "${code}" already exists — add --force to replace it (it is backed up first)`);

  const title = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
  const pct = `${Math.round(factor * 1000) / 10}%`;
  const chart = structuredClone(source);
  chart.code = code;
  chart.metal = metal;
  chart.name = source.name.replace(new RegExp(from, 'i'), title(metal)) + (source.name.match(new RegExp(from, 'i')) ? '' : ` (${title(metal)})`);
  chart.defaultFor = undefined;
  chart.source = {
    file: `${source.source.file} → ${fromCode}`,
    sheet: `${source.source.sheet}; ${title(metal)} = ${pct} of ${title(from)} metal labour${includeSetting ? ' and setting' : ''}`,
    importedAt: new Date().toISOString().slice(0, 10),
  };
  chart.metalChart.rates = source.metalChart.rates.map((r) => ({ ...r, rate: round4(r.rate * factor) }));
  chart.metalChart.stamping = source.metalChart.stamping.map((s) => ({ ...s, pricePerPc: round4(s.pricePerPc * factor) }));
  if (includeSetting) chart.settingChart.rates = source.settingChart.rates.map((r) => ({ ...r, rate: round4(r.rate * factor) }));

  const parsed = priceChartSchema.safeParse(chart);
  if (!parsed.success) throw new Error(`The new chart failed validation:\n${parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')}`);

  console.log(`${fromCode} (${from}) → ${code} (${metal}): "${chart.name}"`);
  console.log(`  metal labour rates × ${factor}: ${chart.metalChart.rates.length}, laser stamping prices: ${chart.metalChart.stamping.length}`);
  console.log(`  setting rates: ${chart.settingChart.rates.length} ${includeSetting ? `× ${factor}` : 'kept as ' + title(from)}`);
  for (const r of source.metalChart.rates.slice(0, 3)) console.log(`  e.g. ${r.rangeId} ${r.chargeType}: ${r.rate} → ${round4(r.rate * factor)}`);
  if (dryRun) return console.log('Dry run — nothing written.');

  const { backup } = await replacePriceChart(chart);
  console.log(`Written data/price-charts/${code}.json${backup ? ` (previous version in ${backup})` : ''}`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
