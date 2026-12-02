import { NextRequest, NextResponse } from 'next/server';
import { intraFactory, loadSkuLines } from '@/lib/skuComparison';
import { parseSkuParams } from '@/lib/skuComparisonParams';
import { intraWorkbook, xlsxResponse } from '@/lib/skuComparisonWorkbook';
import { skuKey } from '@/lib/skuBase';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// GET /api/reports/sku-comparison/intra?sku=<SKU>&factory=<id>&<filters>[&format=xlsx][&invoices=1,2]
// Tab 2: one factory's invoices of the SKU, each per piece with its items, and
// the lowest / highest / weighted average / latest cost. The Excel download
// has the invoice table and (with `invoices`) those invoices side by side.
export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const parsed = await parseSkuParams(p);
  if (parsed instanceof NextResponse) return parsed;
  const sku = p.get('sku');
  const factory = Number(p.get('factory'));
  if (!sku || !factory) return NextResponse.json({ message: 'sku and factory are required' }, { status: 400 });
  // Same load as the SKU list and Tab 1 (cached); intraFactory picks the factory.
  const { lines } = await loadSkuLines({ ...parsed.filter, sku: undefined }, parsed.companies);
  const result = intraFactory(lines, skuKey(sku), factory, parsed.exMetal);
  if (p.get('format') !== 'xlsx') return NextResponse.json({ sku: skuKey(sku), ...result });
  const picked = new Set((p.get('invoices') ?? '').split(',').map(Number).filter(Boolean));
  const body = await intraWorkbook(result, { sku: skuKey(sku), exMetal: parsed.exMetal, compare: result.invoices.filter((i) => picked.has(i.invId ?? 0)) });
  return xlsxResponse(body, `sku-${skuKey(sku)}-intra-factory`);
}
