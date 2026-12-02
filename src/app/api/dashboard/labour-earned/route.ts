import { NextRequest, NextResponse } from 'next/server';
import { buildLabourEarned, listFactories } from '@/lib/labourEarned';
import { parseEarnedParams } from '@/lib/labourEarnedParams';
import { labourEarnedWorkbook } from '@/lib/labourEarnedWorkbook';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// GET /api/dashboard/labour-earned?from=yyyy-mm&to=yyyy-mm&companies=&factories=&metalType=[&refresh=1]
// (refresh=1 reloads from the ERP instead of the cached data — src/lib/swrCache.ts)
// The month × factory grid of Labour Earned vs Chart Calculated across the
// user's companies (src/lib/labourEarned.ts).
// format=xlsx (+ level=company|factory, company=<id> for the factory level)
// downloads the month matrix as on screen.
export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const parsed = await parseEarnedParams(p);
  if (parsed instanceof NextResponse) return parsed;
  const data = await buildLabourEarned(parsed.filter, parsed.companies, p.get('refresh') === '1');
  if (p.get('format') !== 'xlsx') {
    // Factory filter options: every factory of the selected companies, whatever the other filters.
    // Company filter options: the dashboard companies the user may access.
    return NextResponse.json({ ...data, companyOptions: parsed.companies, factoryOptions: await listFactories(parsed.filter.companyIds) });
  }

  const company = Number(p.get('company')) || null;
  const body = await labourEarnedWorkbook(data, {
    company,
    from: p.get('from'),
    to: p.get('to'),
    metalType: parsed.filter.metalType ?? null,
  });
  return new NextResponse(new Uint8Array(body as ArrayBuffer), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="labour-earned-vs-chart-${new Date().toISOString().slice(0, 10)}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  });
}
