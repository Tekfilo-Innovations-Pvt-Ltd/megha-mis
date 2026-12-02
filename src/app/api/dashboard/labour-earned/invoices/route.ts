import { NextRequest, NextResponse } from 'next/server';
import { listEarnedInvoices } from '@/lib/labourEarned';
import { parseEarnedParams } from '@/lib/labourEarnedParams';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// GET /api/dashboard/labour-earned/invoices?company=&factory=&month=yyyy-mm (+ the dashboard filters)
// Drill-down level 3: one factory's invoices with their Labour Earned and Chart Calculated.
export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const parsed = await parseEarnedParams(p);
  if (parsed instanceof NextResponse) return parsed;
  const company = Number(p.get('company'));
  const factory = Number(p.get('factory'));
  const month = p.get('month');
  if (!parsed.companies.some((c) => c.id === company)) return NextResponse.json({ message: 'No access to that company' }, { status: 403 });
  if (!factory) return NextResponse.json({ message: 'factory is required' }, { status: 400 });
  if (month && !/^\d{4}-\d{2}$/.test(month)) return NextResponse.json({ message: 'month must be yyyy-mm' }, { status: 400 });

  const invoices = await listEarnedInvoices({ ...parsed.filter, companyIds: [company], factoryId: factory, month: month ?? undefined });
  return NextResponse.json({ invoices });
}
