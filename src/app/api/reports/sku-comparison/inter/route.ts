import { NextRequest, NextResponse } from 'next/server';
import { interFactory, loadSkuLines } from '@/lib/skuComparison';
import { parseSkuParams } from '@/lib/skuComparisonParams';
import { costMatrixWorkbook, xlsxResponse } from '@/lib/skuComparisonWorkbook';
import { skuKey } from '@/lib/skuBase';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// GET /api/reports/sku-comparison/inter?sku=<SKU>&<filters>[&format=xlsx]
// Tab 1: the SKU per factory, per piece. The factory filter picks the columns.
export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const parsed = await parseSkuParams(p);
  if (parsed instanceof NextResponse) return parsed;
  const sku = p.get('sku');
  if (!sku) return NextResponse.json({ message: 'sku is required' }, { status: 400 });
  // The SKU filter text must not narrow the SKU being opened.
  const { lines } = await loadSkuLines({ ...parsed.filter, sku: undefined }, parsed.companies);
  const groups = interFactory(lines, skuKey(sku));
  if (p.get('format') !== 'xlsx') return NextResponse.json({ sku: skuKey(sku), groups });
  const body = await costMatrixWorkbook(groups, { title: `SKU ${skuKey(sku)} — Inter-Factory Comparison`, columns: 'factory', exMetal: parsed.exMetal });
  return xlsxResponse(body, `sku-${skuKey(sku)}-inter-factory`);
}
