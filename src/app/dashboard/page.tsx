'use client';

import { useEffect, useMemo, useState } from 'react';
import { useSession } from 'next-auth/react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowDownTrayIcon, ChevronRightIcon } from '@heroicons/react/24/outline';
import type { LabourEarned } from '@/lib/labourEarned';
import { buildMatrix, monthLabel, periodLabel, type Matrix, type Pair } from '@/lib/labourEarnedMatrix';
import { fmtDate, fmtNum } from '@/lib/format';
import { METAL_TYPES } from '@/lib/metalType';
import { Card, DataAsOf, MultiSelect, PeriodFilter, Section, defaultPeriod, fyLabel, getJson, inputClass, type Period } from '@/components/ReportUi';

// Dashboard: Labour Earned vs Chart Calculated (replaced the Factory Invoice &
// Labour vs Chart dashboard, 2026-12-02). Across the dashboard companies
// (src/lib/dashboardCompanies.ts: AAA and RTPHK) — not the sidebar company —
// filtered by the Company dropdown.
// Drill-down: Company → Factory → Invoice → Item; every level is the sum of the
// one below (src/lib/labourEarned.ts).

type Response = LabourEarned & { companyOptions: { id: number; name: string }[]; factoryOptions: { id: number; name: string; companyId: number }[] };
type Invoice = { invId: number; invNo: string; invDt: string; companyId: number; items: number; compared: number; labour: number; chart: number };
type Item = {
  invDetId: number;
  jewNo: string;
  skuNo: string | null;
  bagNo: string | null;
  productType: string | null;
  metalType: string;
  qty: number;
  compared: boolean;
  labour: number;
  chart: number;
  totalLabour: number;
};

// Labour Earned = blue, Chart Calculated = orange; one shade per company / factory.
const BLUES = ['#1e3a8a', '#2563eb', '#60a5fa', '#1d4ed8', '#93c5fd', '#3b82f6', '#172554', '#bfdbfe'];
const ORANGES = ['#9a3412', '#ea580c', '#fb923c', '#c2410c', '#fdba74', '#f97316', '#7c2d12', '#fed7aa'];
const blue = (i: number) => BLUES[i % BLUES.length];
const orange = (i: number) => ORANGES[i % ORANGES.length];

const compactFmt = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 2 });
const compact = (n: number) => compactFmt.format(n);

// The hovered segment: month, company / factory, its two amounts.
function SegmentTooltip({ active, payload, label, names, currency }: { active?: boolean; payload?: { dataKey?: unknown; payload?: Record<string, number> }[]; label?: string; names: Map<number, string>; currency: string }) {
  if (!active || !payload?.length) return null;
  const key = String(payload[0].dataKey ?? '');
  const id = Number(key.slice(2));
  const row = payload[0].payload ?? {};
  return (
    <div className="bg-white border border-slate-200 rounded-lg shadow px-3 py-2 text-xs">
      <div className="font-semibold text-slate-900">{label ? monthLabel(label) : ''}</div>
      <div className="text-slate-600 mb-1">{names.get(id)}</div>
      <div className="tabular-nums">Labour Earned: <b>{fmtNum(row[`L_${id}`] ?? 0)}</b> {currency}</div>
      <div className="tabular-nums">Chart Calculated: <b>{fmtNum(row[`C_${id}`] ?? 0)}</b> {currency}</div>
    </div>
  );
}

const cellText = (p: Pair | null, k: keyof Pair) => (p == null ? <span className="text-slate-300">—</span> : fmtNum(p[k]));

function MatrixTable({ m, onColumn, onCell }: { m: Matrix; onColumn?: (key: number) => void; onCell?: (key: number, month: string) => void }) {
  const sub = 'w-28 min-w-[7rem] px-2 py-1.5 text-right tabular-nums';
  const groupBorder = 'border-l border-slate-200';
  return (
    <div className="overflow-x-auto">
      <table className="text-sm border-separate border-spacing-0">
        <thead className="text-xs text-slate-600">
          <tr>
            <th rowSpan={2} className="sticky left-0 z-10 bg-slate-100 w-28 min-w-[7rem] px-2 py-1.5 text-left font-semibold border-b border-slate-200">
              Month
            </th>
            {m.columns.map((c) => (
              <th key={c.key} colSpan={2} className={`bg-slate-50 px-2 py-1.5 font-semibold text-center ${groupBorder}`}>
                {onColumn ? (
                  <button onClick={() => onColumn(c.key)} className="text-amber-700 hover:underline">{c.name}</button>
                ) : (
                  c.name
                )}
              </th>
            ))}
            <th colSpan={2} className={`bg-slate-100 px-2 py-1.5 font-semibold text-center ${groupBorder}`}>Grand Total</th>
          </tr>
          <tr>
            {[...m.columns.map((c) => c.index), -1].map((idx, g) => (
              <PairHead key={g} idx={idx} className={`${sub} border-b border-slate-200 ${groupBorder} ${idx < 0 ? 'bg-slate-100' : 'bg-slate-50'}`} />
            ))}
          </tr>
        </thead>
        <tbody>
          {m.months.map((month, i) => (
            <tr key={month} className="hover:bg-amber-50/40">
              <td className="sticky left-0 z-10 bg-white px-2 py-1.5 font-medium text-slate-700 border-b border-slate-100">{monthLabel(month)}</td>
              {m.cells[i].map((p, j) => (
                <PairCells
                  key={j}
                  p={p}
                  className={`${sub} border-b border-slate-100`}
                  onClick={p && onCell ? () => onCell(m.columns[j].key, month) : undefined}
                />
              ))}
              <PairCells p={m.rowTotals[i]} className={`${sub} border-b border-slate-100 bg-slate-50 font-medium`} />
            </tr>
          ))}
          <tr className="font-semibold">
            <td className="sticky left-0 z-10 bg-slate-100 px-2 py-1.5 border-t border-slate-300">Total</td>
            {m.columnTotals.map((p, j) => (
              <PairCells key={j} p={p} className={`${sub} bg-slate-50 border-t border-slate-300`} />
            ))}
            <PairCells p={m.grand} className={`${sub} bg-slate-100 border-t border-slate-300`} />
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function PairHead({ idx, className }: { idx: number; className: string }) {
  return (
    <>
      <th className={`${className} font-medium`}>
        <span className="inline-block h-2 w-2 rounded-sm mr-1" style={{ background: idx < 0 ? '#2563eb' : blue(idx) }} />
        Labour Earned
      </th>
      <th className={`${className.replace('border-l border-slate-200', '')} font-medium`}>
        <span className="inline-block h-2 w-2 rounded-sm mr-1" style={{ background: idx < 0 ? '#ea580c' : orange(idx) }} />
        Chart Calc.
      </th>
    </>
  );
}

function PairCells({ p, className, onClick }: { p: Pair | null; className: string; onClick?: () => void }) {
  const cls = `${className} ${onClick ? 'cursor-pointer hover:text-amber-700 hover:underline' : ''}`;
  return (
    <>
      <td className={`${cls} border-l border-slate-200`} onClick={onClick}>{cellText(p, 'labour')}</td>
      <td className={cls} onClick={onClick}>{cellText(p, 'chart')}</td>
    </>
  );
}

export default function DashboardPage() {
  const session = useSession().data;

  // A financial year (whole months, from / to = yyyy-mm) or Custom (any dates, yyyy-mm-dd).
  const [period, setPeriod] = useState<Period>(defaultPeriod);
  const { fy, from, to } = period;
  const [companies, setCompanies] = useState<number[]>([]);
  const [factories, setFactories] = useState<number[]>([]);
  const [metalType, setMetalType] = useState('');
  // Drill-down below the filters: company → factory (+ month) → invoice.
  const [drillCompany, setDrillCompany] = useState<number | null>(null);
  const [drillFactory, setDrillFactory] = useState<{ id: number; month: string | null } | null>(null);
  const [drillInvoice, setDrillInvoice] = useState<{ invId: number; invNo: string } | null>(null);

  // One company in the Company filter = its factory view.
  const company = companies.length === 1 ? companies[0] : drillCompany;
  const clearDrill = () => {
    setDrillCompany(null);
    setDrillFactory(null);
    setDrillInvoice(null);
  };

  const reset = () => {
    setPeriod(defaultPeriod());
    setCompanies([]);
    setFactories([]);
    setMetalType('');
    clearDrill();
  };

  const params = useMemo(() => {
    const p = new URLSearchParams({ from, to });
    if (companies.length) p.set('companies', companies.join(','));
    if (factories.length) p.set('factories', factories.join(','));
    if (metalType) p.set('metalType', metalType);
    return p.toString();
  }, [from, to, companies, factories, metalType]);

  const q = useQuery({
    queryKey: ['labour-earned', params],
    queryFn: () => getJson<Response>(`/api/dashboard/labour-earned?${params}`),
    enabled: !!session,
    placeholderData: keepPreviousData,
  });
  const d = q.data;
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  // Reload from the ERP instead of the server's cached data.
  const refresh = async () => {
    setRefreshing(true);
    try {
      queryClient.setQueryData(['labour-earned', params], await getJson<Response>(`/api/dashboard/labour-earned?${params}&refresh=1`));
      await queryClient.invalidateQueries({ queryKey: ['labour-earned-invoices'] });
    } finally {
      setRefreshing(false);
    }
  };
  const currency = d?.currencies.join(' / ') ?? '';
  // The dashboard's companies (src/lib/dashboardCompanies.ts) the user may access.
  const companyOptions = useMemo(() => d?.companyOptions ?? [], [d]);

  const invoicesQ = useQuery({
    queryKey: ['labour-earned-invoices', params, company, drillFactory],
    queryFn: () =>
      getJson<{ invoices: Invoice[] }>(
        `/api/dashboard/labour-earned/invoices?${params}&company=${company}&factory=${drillFactory!.id}${drillFactory!.month ? `&month=${drillFactory!.month}` : ''}`,
      ),
    enabled: company != null && drillFactory != null,
  });
  const itemsQ = useQuery({
    queryKey: ['labour-earned-items', company, drillInvoice?.invId, metalType],
    queryFn: () => getJson<{ items: Item[] }>(`/api/dashboard/labour-earned/items?company=${company}&invId=${drillInvoice!.invId}${metalType ? `&metalType=${metalType}` : ''}`),
    enabled: company != null && drillInvoice != null,
  });

  // Factory filter: the factories of the selected companies (all companies when none selected).
  const factoryOptions = useMemo(
    () => (d?.factoryOptions ?? []).filter((f) => companies.length === 0 || companies.includes(f.companyId)),
    [d, companies],
  );
  useEffect(() => {
    // Drop factories that no longer belong to the selected companies.
    if (d && factories.some((id) => !factoryOptions.some((f) => f.id === id))) setFactories(factories.filter((id) => factoryOptions.some((f) => f.id === id)));
  }, [d, factories, factoryOptions]);

  const matrix = useMemo(() => (d ? buildMatrix(d, company, from, to) : null), [d, company, from, to]);
  const names = useMemo(() => new Map((matrix?.columns ?? []).map((c) => [c.key, c.name])), [matrix]);
  const companyName = (id: number | null) => companyOptions.find((c) => c.id === id)?.name ?? '';
  const factoryName = (id: number) => d?.factories.find((f) => f.id === id)?.name ?? d?.factoryOptions.find((f) => f.id === id)?.name ?? '';

  const chartData = useMemo(
    () =>
      matrix?.months.map((month, i) => {
        const row: Record<string, string | number> = { month };
        matrix.columns.forEach((c, j) => {
          row[`L_${c.key}`] = matrix.cells[i][j]?.labour ?? 0;
          row[`C_${c.key}`] = matrix.cells[i][j]?.chart ?? 0;
        });
        return row;
      }) ?? [],
    [matrix],
  );

  // Right-hand panel: one row per company / factory.
  const panel = useMemo(() => {
    if (!matrix || !d) return [];
    return matrix.columns.map((c, j) => ({
      ...c,
      ...matrix.columnTotals[j],
      factories: matrix.level === 'company' ? d.factories.filter((f) => f.companyId === c.key).length : null,
    }));
  }, [matrix, d]);
  const panelMax = Math.max(1, ...panel.map((p) => Math.max(p.labour, p.chart)));

  const drillTo = (key: number) => {
    if (matrix?.level === 'company') {
      setDrillCompany(key);
      setDrillFactory(null);
    } else setDrillFactory({ id: key, month: null });
    setDrillInvoice(null);
  };

  const metalLabel = METAL_TYPES.find((t) => t.code === metalType)?.label ?? 'All';
  const filterSummary = [
    `${fyLabel(fy)}: ${periodLabel(from)} – ${periodLabel(to)}`,
    companies.length ? companies.map(companyName).join(', ') : `All companies (${companyOptions.length})`,
    factories.length ? `${factories.length} factor${factories.length === 1 ? 'y' : 'ies'}` : 'All factories',
    `Metal: ${metalLabel}`,
  ];
  const exportUrl = `/api/dashboard/labour-earned?${params}&format=xlsx${company != null ? `&company=${company}` : ''}`;
  const drillInvoices = invoicesQ.data?.invoices ?? [];
  const invTotal = drillInvoices.reduce((s, x) => ({ labour: s.labour + x.labour, chart: s.chart + x.chart }), { labour: 0, chart: 0 });
  const items = itemsQ.data?.items ?? [];
  const itemTotal = items.reduce((s, x) => ({ labour: s.labour + x.labour, chart: s.chart + x.chart }), { labour: 0, chart: 0 });

  return (
    <div className="space-y-4 max-w-[90rem]">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Dashboard</h1>
        <h2 className="text-sm font-semibold text-slate-700">Labour Earned vs Chart Calculated</h2>
        <p className="text-sm text-slate-500">
          Labour billed on factory invoice items against the factory price chart&apos;s labour for the same items, by invoice month — across companies.
        </p>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 flex flex-wrap items-end gap-3">
        <PeriodFilter value={period} onChange={setPeriod} />
        <MultiSelect label="Company" options={companyOptions} value={companies} onChange={(v) => { setCompanies(v); clearDrill(); }} />
        <MultiSelect label="Factory" options={factoryOptions} value={factories} onChange={(v) => { setFactories(v); setDrillFactory(null); setDrillInvoice(null); }} />
        <label className="text-sm">
          <span className="block text-xs text-slate-500 mb-0.5">Metal Type</span>
          <select value={metalType} onChange={(e) => setMetalType(e.target.value)} className={`${inputClass} w-44`}>
            <option value="">All</option>
            {METAL_TYPES.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
          </select>
        </label>
        <button onClick={reset} className="px-3 py-1.5 text-sm rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50">Reset Filters</button>
        {q.isFetching && !refreshing ? <span className="text-xs text-slate-400 pb-2">Loading…</span> : <span className="pb-2 ml-auto"><DataAsOf loadedAt={d?.loadedAt} onRefresh={refresh} refreshing={refreshing} /></span>}
      </div>

      {q.isError && <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-sm">{(q.error as Error).message}</div>}
      {d && d.currencies.length > 1 && (
        <div className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl px-4 py-2 text-sm">
          The selected companies use charts in different currencies ({d.currencies.join(', ')}) — totals across them mix currencies.
        </div>
      )}

      {/* Summary cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <Card
          label="Total Labour Earned"
          swatch="#2563eb"
          value={d ? <>{compact(d.totals.labour)} <span className="text-sm font-normal text-slate-500">{currency}</span></> : '—'}
          sub={d ? `${fmtNum(d.totals.labour)} ${currency} · ${fmtNum(d.totals.comparedItems, 0)} of ${fmtNum(d.totals.items, 0)} items compared` : undefined}
        />
        <Card
          label="Total Chart Calculated"
          swatch="#ea580c"
          value={d ? <>{compact(d.totals.chart)} <span className="text-sm font-normal text-slate-500">{currency}</span></> : '—'}
          sub={d ? `${fmtNum(d.totals.chart)} ${currency}` : undefined}
        />
        <Card
          label="Applied Filters"
          value={<span className="text-sm font-normal text-slate-700 leading-snug block">{filterSummary.map((s) => <span key={s} className="block">{s}</span>)}</span>}
        />
      </div>
      {d && d.totals.uncompared !== 0 && (
        <p className="text-xs text-slate-500 -mt-1">
          Not in either amount: {fmtNum(d.totals.uncompared)} {currency} of invoice labour the chart can&apos;t price (silver / platinum, other currency, processes not in the chart). See the Labour vs Chart report for the detail.
        </p>
      )}

      {/* Breadcrumb */}
      <nav className="flex items-center gap-1 text-sm">
        {companies.length !== 1 ? (
          <button onClick={clearDrill} className={company == null ? 'font-semibold text-slate-900' : 'text-amber-700 hover:underline'}>All companies</button>
        ) : null}
        {company != null && (
          <>
            {companies.length !== 1 && <ChevronRightIcon className="h-4 w-4 text-slate-400" />}
            <button onClick={() => { setDrillFactory(null); setDrillInvoice(null); }} className={drillFactory == null ? 'font-semibold text-slate-900' : 'text-amber-700 hover:underline'}>
              {companyName(company)}
            </button>
          </>
        )}
        {drillFactory && (
          <>
            <ChevronRightIcon className="h-4 w-4 text-slate-400" />
            <button onClick={() => setDrillInvoice(null)} className={drillInvoice == null ? 'font-semibold text-slate-900' : 'text-amber-700 hover:underline'}>
              {factoryName(drillFactory.id)}{drillFactory.month ? ` · ${monthLabel(drillFactory.month)}` : ''}
            </button>
          </>
        )}
        {drillInvoice && (
          <>
            <ChevronRightIcon className="h-4 w-4 text-slate-400" />
            <span className="font-semibold text-slate-900">{drillInvoice.invNo}</span>
          </>
        )}
      </nav>

      {/* Chart + company / factory panel */}
      {matrix && (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <div className="xl:col-span-2">
            <Section
              title="Month-wise Labour Earned vs Chart Calculated"
              sub={`Per month: blue = Labour Earned, orange = Chart Calculated, stacked by ${matrix.level}. ${currency}`}
            >
              {matrix.columns.length === 0 ? (
                <p className="text-sm text-slate-500">No invoice items for these filters.</p>
              ) : (
                <>
                  <div className="h-80">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData} barGap={2} barCategoryGap="18%">
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                        <XAxis dataKey="month" tickFormatter={(m: string) => monthLabel(m).replace(' 20', " '")} tick={{ fontSize: 11 }} />
                        <YAxis tickFormatter={(v: number) => compact(v)} tick={{ fontSize: 11 }} width={56} />
                        <Tooltip shared={false} cursor={{ fill: '#f8fafc' }} content={<SegmentTooltip names={names} currency={currency} />} />
                        {matrix.columns.map((c) => (
                          <Bar key={`L_${c.key}`} dataKey={`L_${c.key}`} stackId="labour" fill={blue(c.index)} isAnimationActive={false} />
                        ))}
                        {matrix.columns.map((c) => (
                          <Bar key={`C_${c.key}`} dataKey={`C_${c.key}`} stackId="chart" fill={orange(c.index)} isAnimationActive={false} />
                        ))}
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                    {matrix.columns.map((c) => (
                      <span key={c.key} className="flex items-center gap-1">
                        <span className="h-2.5 w-2.5 rounded-sm" style={{ background: blue(c.index) }} />
                        <span className="h-2.5 w-2.5 rounded-sm" style={{ background: orange(c.index) }} />
                        {c.name}
                      </span>
                    ))}
                  </div>
                </>
              )}
            </Section>
          </div>
          <Section
            title={matrix.level === 'company' ? 'Company-wise summary' : `${companyName(company)} — factory-wise`}
            sub={matrix.level === 'company' ? 'Click a company to see its factories' : 'Click a factory to see its invoices'}
          >
            <div className="space-y-3">
              {panel.map((p) => (
                <button key={p.key} onClick={() => drillTo(p.key)} className="block w-full text-left group">
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="font-medium text-slate-800 group-hover:text-amber-700 truncate">{p.name}</span>
                    {p.factories != null && <span className="text-xs text-slate-500 shrink-0">{p.factories} factor{p.factories === 1 ? 'y' : 'ies'}</span>}
                  </div>
                  <div className="mt-1 space-y-0.5">
                    {([['labour', blue(p.index), 'Labour'], ['chart', orange(p.index), 'Chart']] as const).map(([k, color, l]) => (
                      <div key={k} className="flex items-center gap-2 text-xs">
                        <span className="w-10 text-slate-500">{l}</span>
                        <div className="flex-1 h-3 bg-slate-100 rounded-sm overflow-hidden">
                          <div className="h-full rounded-sm" style={{ width: `${(p[k] / panelMax) * 100}%`, background: color }} />
                        </div>
                        <span className="w-24 text-right tabular-nums text-slate-700" title={`${fmtNum(p[k])} ${currency}`}>{fmtNum(p[k], 0)}</span>
                      </div>
                    ))}
                  </div>
                </button>
              ))}
              {panel.length === 0 && <p className="text-sm text-slate-500">Nothing to show.</p>}
            </div>
          </Section>
        </div>
      )}

      {/* Month-wise matrix */}
      {matrix && matrix.columns.length > 0 && (
        <Section
          title={`Month-wise detail — by ${matrix.level}`}
          sub={`${currency}. — = no postings that month; 0.00 = items invoiced but nothing to compare. ${matrix.level === 'factory' ? 'Click an amount to see its invoices.' : 'Click a company to see its factories.'}`}
          action={
            <a href={exportUrl} className="flex items-center gap-1 text-xs text-amber-700 hover:underline shrink-0">
              <ArrowDownTrayIcon className="h-4 w-4" /> Export to Excel
            </a>
          }
        >
          <MatrixTable
            m={matrix}
            onColumn={drillTo}
            onCell={matrix.level === 'factory' ? (key, month) => { setDrillFactory({ id: key, month }); setDrillInvoice(null); } : undefined}
          />
        </Section>
      )}

      {/* Level 3: invoices */}
      {drillFactory && !drillInvoice && (
        <Section
          title={`Invoices — ${factoryName(drillFactory.id)}${drillFactory.month ? `, ${monthLabel(drillFactory.month)}` : ''}`}
          sub="Click an invoice to see its items"
          action={drillFactory.month ? <button onClick={() => setDrillFactory({ ...drillFactory, month: null })} className="text-xs text-amber-700 hover:underline">All months</button> : undefined}
        >
          {invoicesQ.isLoading ? (
            <p className="text-sm text-slate-500">Loading…</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className="text-left font-medium pb-1.5">Invoice</th>
                  <th className="text-left font-medium pb-1.5">Date</th>
                  <th className="text-right font-medium pb-1.5">Items (compared)</th>
                  <th className="text-right font-medium pb-1.5">Labour Earned</th>
                  <th className="text-right font-medium pb-1.5">Chart Calculated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {drillInvoices.map((x) => (
                  <tr key={x.invId} className="hover:bg-slate-50">
                    <td className="py-1.5">
                      <button onClick={() => setDrillInvoice({ invId: x.invId, invNo: x.invNo })} className="text-amber-700 hover:underline">{x.invNo}</button>
                    </td>
                    <td className="py-1.5">{fmtDate(x.invDt)}</td>
                    <td className="py-1.5 text-right tabular-nums">{x.items} ({x.compared})</td>
                    <td className="py-1.5 text-right tabular-nums">{fmtNum(x.labour)}</td>
                    <td className="py-1.5 text-right tabular-nums">{fmtNum(x.chart)}</td>
                  </tr>
                ))}
                <tr className="font-semibold border-t border-slate-300">
                  <td className="py-1.5" colSpan={3}>Total ({drillInvoices.length} invoices)</td>
                  <td className="py-1.5 text-right tabular-nums">{fmtNum(invTotal.labour)}</td>
                  <td className="py-1.5 text-right tabular-nums">{fmtNum(invTotal.chart)}</td>
                </tr>
              </tbody>
            </table>
          )}
        </Section>
      )}

      {/* Level 4: items */}
      {drillInvoice && (
        <Section title={`Items — ${drillInvoice.invNo}`} sub="Labour Earned is only the labour the chart prices; the last column is all labour on the item">
          {itemsQ.isLoading ? (
            <p className="text-sm text-slate-500">Loading…</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-slate-500">
                  <tr>
                    <th className="text-left font-medium pb-1.5">Jewellery</th>
                    <th className="text-left font-medium pb-1.5">SKU</th>
                    <th className="text-left font-medium pb-1.5">Bag</th>
                    <th className="text-left font-medium pb-1.5">Product type</th>
                    <th className="text-left font-medium pb-1.5">Metal</th>
                    <th className="text-right font-medium pb-1.5">Qty</th>
                    <th className="text-right font-medium pb-1.5">Labour Earned</th>
                    <th className="text-right font-medium pb-1.5">Chart Calculated</th>
                    <th className="text-right font-medium pb-1.5">All labour</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((x) => (
                    <tr key={x.invDetId} className={x.compared ? '' : 'text-slate-400'}>
                      <td className="py-1.5">{x.jewNo}</td>
                      <td className="py-1.5">{x.skuNo ?? '—'}</td>
                      <td className="py-1.5">{x.bagNo ?? '—'}</td>
                      <td className="py-1.5">{x.productType ?? '—'}</td>
                      <td className="py-1.5">{x.metalType}</td>
                      <td className="py-1.5 text-right tabular-nums">{fmtNum(x.qty, 0)}</td>
                      <td className="py-1.5 text-right tabular-nums">{x.compared ? fmtNum(x.labour) : 'not compared'}</td>
                      <td className="py-1.5 text-right tabular-nums">{x.compared ? fmtNum(x.chart) : '—'}</td>
                      <td className="py-1.5 text-right tabular-nums">{fmtNum(x.totalLabour)}</td>
                    </tr>
                  ))}
                  <tr className="font-semibold border-t border-slate-300">
                    <td className="py-1.5" colSpan={6}>Total ({items.length} items)</td>
                    <td className="py-1.5 text-right tabular-nums">{fmtNum(itemTotal.labour)}</td>
                    <td className="py-1.5 text-right tabular-nums">{fmtNum(itemTotal.chart)}</td>
                    <td className="py-1.5 text-right tabular-nums">{fmtNum(items.reduce((s, x) => s + x.totalLabour, 0))}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}
    </div>
  );
}
