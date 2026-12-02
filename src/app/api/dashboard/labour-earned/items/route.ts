import { NextRequest, NextResponse } from 'next/server';
import { listEarnedItems } from '@/lib/labourEarned';
import { parseEarnedParams } from '@/lib/labourEarnedParams';

export const dynamic = 'force-dynamic';

// GET /api/dashboard/labour-earned/items?company=&invId= (+ metalType)
// Drill-down level 4: the items of one invoice — they add up to the invoice's row.
export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const parsed = await parseEarnedParams(p);
  if (parsed instanceof NextResponse) return parsed;
  const company = Number(p.get('company'));
  const invId = Number(p.get('invId'));
  if (!parsed.companies.some((c) => c.id === company)) return NextResponse.json({ message: 'No access to that company' }, { status: 403 });
  if (!invId) return NextResponse.json({ message: 'invId is required' }, { status: 400 });

  const items = await listEarnedItems(company, invId, parsed.filter.metalType);
  return NextResponse.json({ items });
}
