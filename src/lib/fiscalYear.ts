// Financial year April → March. Pure — used by the pages' period filter and by
// the server warm-up (src/lib/warmup.ts), which must load exactly the default
// period the pages ask for.

export const FY_START_MONTH = 4;

const pad = (n: number) => String(n).padStart(2, '0');

export function currentFy(now = new Date()) {
  return now.getMonth() + 1 >= FY_START_MONTH ? now.getFullYear() : now.getFullYear() - 1;
}

export function fyMonths(fy: number) {
  return Array.from({ length: 12 }, (_, i) => {
    const m = ((FY_START_MONTH - 1 + i) % 12) + 1;
    return `${m < FY_START_MONTH ? fy + 1 : fy}-${pad(m)}`;
  });
}

// A financial year as months: its first month to its last, or to this month
// while the year is still running.
export function fyMonthRange(fy: number, now = new Date()): { from: string; to: string } {
  const ms = fyMonths(fy);
  const thisMonth = `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
  return { from: ms[0], to: ms[11] > thisMonth && ms[0] <= thisMonth ? thisMonth : ms[11] };
}

// yyyy-mm → its last day, yyyy-mm-dd.
export function monthEndDate(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
