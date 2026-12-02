import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { dashboardCompanyIds } from '@/lib/dashboardCompanies';
import type { CompanyRef, EarnedFilter } from '@/lib/labourEarned';
import { isDate } from '@/lib/labourReportParams';
import { isMetalType, type MetalType } from '@/lib/metalType';

// Query parameters of the Labour Earned vs Chart endpoints:
//   from, to     yyyy-mm (whole invoice months) or yyyy-mm-dd (a Custom date range), inclusive
//   companies    comma-separated company ids (default: every dashboard company the user may access)
//   factories    comma-separated factory ids (default: all)
//   metalType    src/lib/metalType.ts code
// Companies outside the user's own list (granted at sign-in) are refused.

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const ids = (s: string | null) => (s ? s.split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);

function lastDay(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export async function parseEarnedParams(p: URLSearchParams): Promise<{ filter: EarnedFilter; companies: CompanyRef[] } | NextResponse> {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ message: 'Not signed in' }, { status: 401 });
  // The dashboard's companies (src/lib/dashboardCompanies.ts) the user has access to.
  const dashboardIds = dashboardCompanyIds();
  const companies: CompanyRef[] = (session.user?.companies ?? []).filter((c) => dashboardIds.includes(c.id));
  if (companies.length === 0) return NextResponse.json({ message: 'You have no access to the dashboard companies' }, { status: 403 });

  const from = p.get('from');
  const to = p.get('to');
  const valid = (s: string | null) => !s || MONTH.test(s) || isDate(s);
  if (!valid(from) || !valid(to)) {
    return NextResponse.json({ message: 'from / to must be yyyy-mm or yyyy-mm-dd' }, { status: 400 });
  }
  if (from && to && from > to) return NextResponse.json({ message: 'From is after To' }, { status: 400 });
  const requested = ids(p.get('companies'));
  const allowed = new Set(companies.map((c) => c.id));
  if (requested.some((id) => !allowed.has(id))) {
    return NextResponse.json({ message: 'No access to that company' }, { status: 403 });
  }
  const metalType = p.get('metalType');
  return {
    companies,
    filter: {
      companyIds: requested.length ? requested : companies.map((c) => c.id),
      // A month covers the whole month; a date (Custom range) is taken as is.
      from: from ? (isDate(from) ? from : `${from}-01`) : undefined,
      to: to ? (isDate(to) ? to : lastDay(to)) : undefined,
      factoryIds: ids(p.get('factories')),
      metalType: isMetalType(metalType) ? (metalType as MetalType) : undefined,
    },
  };
}
