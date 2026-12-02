import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { skuComparisonCompanyIds } from '@/lib/dashboardCompanies';
import type { CompanyRef } from '@/lib/labourEarned';
import { isDate } from '@/lib/labourReportParams';
import { isMetalType, type MetalType } from '@/lib/metalType';
import type { SkuFilter } from '@/lib/skuComparison';

// Query parameters shared by the SKU Wise Labour Comparison endpoints:
//   from, to         yyyy-mm (whole months) or yyyy-mm-dd, inclusive
//   companies        comma-separated ids (default: the report's companies the user may access)
//   factories        comma-separated factory ids
//   sku              part of the SKU number
//   categories, subCategories, metalTypes, purities, currencies   comma-separated
//   jobCategory      default Normal; "all" for every job category
//   sharedOnly, variationOnly, exMetal   1 / 0 (exMetal: totals without the metal value)
//   threshold        price variation threshold in % (default 5)

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const ids = (s: string | null) => (s ? s.split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0) : []);
const list = (s: string | null) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : []);
function monthEnd(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export async function parseSkuParams(
  p: URLSearchParams,
): Promise<{ filter: SkuFilter; companies: CompanyRef[]; sharedOnly: boolean; variationOnly: boolean; exMetal: boolean; thresholdPct: number } | NextResponse> {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ message: 'Not signed in' }, { status: 401 });
  const reportIds = skuComparisonCompanyIds();
  const companies: CompanyRef[] = (session.user?.companies ?? []).filter((c) => reportIds.includes(c.id));
  if (companies.length === 0) return NextResponse.json({ message: 'You have no access to the report companies' }, { status: 403 });

  const from = p.get('from');
  const to = p.get('to');
  const valid = (s: string | null) => !s || MONTH.test(s) || isDate(s);
  if (!valid(from) || !valid(to)) return NextResponse.json({ message: 'from / to must be yyyy-mm or yyyy-mm-dd' }, { status: 400 });
  const requested = ids(p.get('companies'));
  if (requested.some((id) => !companies.some((c) => c.id === id))) return NextResponse.json({ message: 'No access to that company' }, { status: 403 });
  const jobCategory = p.get('jobCategory');

  return {
    companies,
    sharedOnly: p.get('sharedOnly') !== '0',
    variationOnly: p.get('variationOnly') === '1',
    exMetal: p.get('exMetal') === '1',
    thresholdPct: Math.min(100, Math.max(0, Number(p.get('threshold')) || 5)),
    filter: {
      companyIds: requested.length ? requested : companies.map((c) => c.id),
      from: from ? (isDate(from) ? from : `${from}-01`) : undefined,
      to: to ? (isDate(to) ? to : monthEnd(to)) : undefined,
      factoryIds: ids(p.get('factories')),
      sku: p.get('sku')?.trim() || undefined,
      categories: list(p.get('categories')),
      subCategories: list(p.get('subCategories')),
      metalTypes: list(p.get('metalTypes')).filter(isMetalType) as MetalType[],
      purities: list(p.get('purities')),
      currencies: list(p.get('currencies')),
      jobCategory: jobCategory === 'all' ? '' : jobCategory || 'Normal',
    },
  };
}
