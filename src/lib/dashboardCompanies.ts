// Companies the Dashboard (Labour Earned vs Chart) covers — ERP company ids.
// Set DASHBOARD_COMPANY_IDS in .env (comma-separated) to change them; the
// default is the two companies the dashboard was asked for (2026-12-02):
// 5 = RT PRODUCTION (RTPHK), 10 = AAA JEWELRY CO., LTD in the rt_mis ERP.
// A user still sees only those of them they have access to.
const DEFAULT_IDS = [5, 10];

const idsFromEnv = (value: string | undefined) =>
  (value ?? '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);

export function dashboardCompanyIds(): number[] {
  const fromEnv = idsFromEnv(process.env.DASHBOARD_COMPANY_IDS);
  return fromEnv.length ? fromEnv : DEFAULT_IDS;
}

// Companies the SKU Wise Labour Comparison report covers (2026-12-02): RTPHK,
// AAA and ADG PRODUCTION (ADGPHK, id 7). Override with SKU_COMPARISON_COMPANY_IDS.
const SKU_COMPARISON_DEFAULT_IDS = [5, 7, 10];

export function skuComparisonCompanyIds(): number[] {
  const fromEnv = idsFromEnv(process.env.SKU_COMPARISON_COMPANY_IDS);
  return fromEnv.length ? fromEnv : SKU_COMPARISON_DEFAULT_IDS;
}
