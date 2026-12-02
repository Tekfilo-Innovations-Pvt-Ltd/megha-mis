import { NextRequest, NextResponse } from 'next/server';
import { listFactories } from '@/lib/labourEarned';
import { filterOptions, loadSkuLines, summariseSkus } from '@/lib/skuComparison';
import { parseSkuParams } from '@/lib/skuComparisonParams';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// GET /api/reports/sku-comparison?<filters> (src/lib/skuComparisonParams.ts)
// The SKU list of the SKU Wise Labour Comparison report, with the filter options.
export async function GET(request: NextRequest) {
  const parsed = await parseSkuParams(request.nextUrl.searchParams);
  if (parsed instanceof NextResponse) return parsed;
  const [{ lines, zeroQty, unknownCurrency, loadedAt }, factoryOptions] = await Promise.all([
    loadSkuLines(parsed.filter, parsed.companies, request.nextUrl.searchParams.get('refresh') === '1'),
    listFactories(parsed.filter.companyIds),
  ]);
  return NextResponse.json({
    loadedAt, // "data as of" (ms); refresh=1 reloads from the ERP
    companyOptions: parsed.companies,
    factoryOptions,
    options: filterOptions(lines),
    skus: summariseSkus(lines, { sharedOnly: parsed.sharedOnly, variationOnly: parsed.variationOnly, thresholdPct: parsed.thresholdPct, exMetal: parsed.exMetal }),
    excluded: { zeroQty, unknownCurrency },
  });
}
