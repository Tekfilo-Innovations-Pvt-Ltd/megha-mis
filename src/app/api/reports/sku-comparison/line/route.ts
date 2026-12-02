import { NextRequest, NextResponse } from 'next/server';
import { lineDetail } from '@/lib/skuComparison';
import { parseSkuParams } from '@/lib/skuComparisonParams';

export const dynamic = 'force-dynamic';

// GET /api/reports/sku-comparison/line?invDetId=
// The last drill-down level: one invoice line's components, labour and other
// charges exactly as in the ERP, in the invoice's own currency.
export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const parsed = await parseSkuParams(p);
  if (parsed instanceof NextResponse) return parsed;
  const invDetId = Number(p.get('invDetId'));
  if (!invDetId) return NextResponse.json({ message: 'invDetId is required' }, { status: 400 });
  const detail = await lineDetail(invDetId, parsed.companies.map((c) => c.id));
  if (!detail) return NextResponse.json({ message: 'Line not found' }, { status: 404 });
  return NextResponse.json(detail);
}
