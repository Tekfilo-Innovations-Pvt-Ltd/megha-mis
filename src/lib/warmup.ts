import erp from '@/lib/erp';
import { dashboardCompanyIds, skuComparisonCompanyIds } from '@/lib/dashboardCompanies';
import { currentFy, fyMonthRange, monthEndDate } from '@/lib/fiscalYear';
import { buildLabourEarned } from '@/lib/labourEarned';
import { loadSkuLines } from '@/lib/skuComparison';

// Keeps the default views ready: the Dashboard and the SKU Wise Labour
// Comparison for the current financial year, every company. Run at server
// start (src/instrumentation.ts) and every WARM_EVERY_MS after, it goes through
// the same caches the pages use (src/lib/swrCache.ts), so the first person to
// open a page gets an answer from memory instead of waiting on the remote ERP,
// and data is never more than about ten minutes old. MIS_WARMUP=0 turns it off.

const WARM_EVERY_MS = 4 * 60 * 1000;
let started = false;

async function warm() {
  const t = Date.now();
  try {
    // The period exactly as the pages ask for it by default (months → dates, as the APIs parse them).
    const months = fyMonthRange(currentFy());
    const from = `${months.from}-01`;
    const to = monthEndDate(months.to);
    const ids = Array.from(new Set([...dashboardCompanyIds(), ...skuComparisonCompanyIds()]));
    const rows = await erp.$queryRaw<{ id: number; name: string }[]>`SELECT company_id AS id, company_name AS name FROM tbl_company WHERE company_id = ANY(${ids}::int[])`;
    const companies = rows.map((r) => ({ id: r.id, name: r.name }));
    await Promise.all([
      buildLabourEarned({ companyIds: dashboardCompanyIds(), from, to }, companies),
      loadSkuLines({ companyIds: skuComparisonCompanyIds(), from, to, jobCategory: 'Normal' }, companies),
    ]);
    console.log(`[warmup] default views ready (${from} – ${to}) in ${Date.now() - t} ms`);
  } catch (e) {
    console.warn('[warmup] failed — pages will load on demand:', e instanceof Error ? e.message.split('\n')[0] : e);
  }
}

export function startWarmup() {
  if (started || process.env.MIS_WARMUP === '0' || !process.env.DATABASE_URL) return;
  started = true;
  setTimeout(() => void warm(), 2000).unref?.();
  setInterval(() => void warm(), WARM_EVERY_MS).unref?.();
}
