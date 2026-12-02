import { describe, expect, it } from 'vitest';
import { buildMatrix, monthsBetween, periodLabel } from '@/lib/labourEarnedMatrix';

const data = {
  companies: [
    { id: 1, name: 'AAA', currency: 'USD', chartName: 'W8' },
    { id: 2, name: 'RTPHK', currency: 'USD', chartName: 'W8' },
  ],
  factories: [
    { id: 10, name: 'F-A1', companyId: 1 },
    { id: 11, name: 'F-A2', companyId: 1 },
    { id: 20, name: 'F-R1', companyId: 2 },
  ],
  cells: [
    { month: '2026-04', companyId: 1, factoryId: 10, items: 3, compared: 3, labour: 100.1, chart: 90.2 },
    { month: '2026-04', companyId: 1, factoryId: 11, items: 1, compared: 1, labour: 50, chart: 60 },
    { month: '2026-04', companyId: 2, factoryId: 20, items: 2, compared: 0, labour: 0, chart: 0 },
    { month: '2026-06', companyId: 2, factoryId: 20, items: 1, compared: 1, labour: 10, chart: 12 },
  ],
};

describe('monthsBetween', () => {
  it('crosses the year', () => {
    expect(monthsBetween('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });
});

describe('buildMatrix', () => {
  it('company level: every month a row, no postings = null, zero kept as 0', () => {
    const m = buildMatrix(data, null, '2026-04', '2026-06');
    expect(m.months).toEqual(['2026-04', '2026-05', '2026-06']);
    expect(m.columns.map((c) => c.name)).toEqual(['AAA', 'RTPHK']);
    expect(m.cells[0][0]).toEqual({ labour: 150.1, chart: 150.2 });
    expect(m.cells[0][1]).toEqual({ labour: 0, chart: 0 });
    expect(m.cells[1]).toEqual([null, null]);
    expect(m.rowTotals[1]).toBeNull();
    expect(m.columnTotals).toEqual([{ labour: 150.1, chart: 150.2 }, { labour: 10, chart: 12 }]);
    expect(m.grand).toEqual({ labour: 160.1, chart: 162.2 });
  });

  it('a custom date range shows the months it touches', () => {
    const m = buildMatrix(data, null, '2026-04-15', '2026-06-10');
    expect(m.months).toEqual(['2026-04', '2026-05', '2026-06']);
    expect(periodLabel('2026-04-05')).toBe('05-Apr-2026');
    expect(periodLabel('2026-04')).toBe('Apr 2026');
  });

  it('factory level reconciles with the company column', () => {
    const company = buildMatrix(data, null, '2026-04', '2026-06');
    const f = buildMatrix(data, 1, '2026-04', '2026-06');
    expect(f.level).toBe('factory');
    expect(f.columns.map((c) => c.key)).toEqual([10, 11]);
    expect(f.grand).toEqual(company.columnTotals[0]);
  });
});
