'use client';

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronDownIcon, ExclamationTriangleIcon, MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { CUSTOM, DataAsOf, currentFy, defaultPeriod, fyLabel, fyPeriod, getJson, type FyChoice, type Period } from '@/components/ReportUi';
import CostMatrixTable from '@/components/sku/CostMatrixTable';
import { fmtDate, fmtNum } from '@/lib/format';
import { periodLabel } from '@/lib/labourEarnedMatrix';
import { METAL_TYPES } from '@/lib/metalType';
import { totalOf, type CostGroup, type Section, type SkuSummary } from '@/lib/skuCost';
import { buildCostMatrix, explainDifference, pairDiff } from '@/lib/skuMatrix';
import { intraPdf, matrixPdf } from '@/lib/skuPdf';

// Reports → SKU Wise Labour Comparison (rules: src/lib/skuComparison.ts and
// src/lib/skuCost.ts). Tab 1 compares a SKU across companies and factories;
// Tab 2 compares one factory's invoices of it. Every value per single piece, USD.

type ListResponse = {
  loadedAt: number;
  companyOptions: { id: number; name: string }[];
  factoryOptions: { id: number; name: string; companyId: number }[];
  options: { categories: string[]; subCategories: string[]; purities: string[]; currencies: string[]; componentTypes: string[]; labourTypes: string[] };
  skus: SkuSummary[];
  excluded: { zeroQty: number; unknownCurrency: number };
};
type Item = CostGroup & { invDetId: number; jewNo: string; bagNo: string | null; skuNo: string | null };
type Invoice = CostGroup & { items: Item[] };
type Ref = { invId: number | null; invNo: string | null; invDt: string | null } | null;
type IntraResponse = { sku: string; total: CostGroup; invoices: Invoice[]; stats: Record<string, number | null>; refs: { lowest: Ref; highest: Ref; latest: Ref } };
type LineDetail = {
  head: { inv_no: string; inv_dt: string; factory: string; currency: string; exchange_rate: number; usd: number | null; qty: number; gross_wt: number | null; jew_no: string; sku_no: string | null };
  components: Record<string, unknown>[];
  labour: Record<string, unknown>[];
  charges: Record<string, unknown>[];
};
type Tab = 'inter' | 'intra';

interface Filters {
  period: Period;
  companies: number[];
  factories: number[];
  sku: string;
  categories: string[];
  subCategories: string[];
  metalTypes: string[];
  purities: string[];
  currencies: string[];
  componentTypes: string[];
  labourTypes: string[];
  jobCategory: string;
  threshold: number;
  sharedOnly: boolean;
  variationOnly: boolean;
  exMetal: boolean;
}
const initialFilters = (): Filters => ({
  period: defaultPeriod(),
  companies: [],
  factories: [],
  sku: '',
  categories: [],
  subCategories: [],
  metalTypes: [],
  purities: [],
  currencies: [],
  componentTypes: [],
  labourTypes: [],
  jobCategory: 'Normal',
  threshold: 5,
  sharedOnly: true,
  variationOnly: false,
  exMetal: false,
});

const n = (v: number | null | undefined, d = 2) => (v == null ? <span className="text-slate-300">—</span> : fmtNum(v, d));
const signed = (v: number | null | undefined, d = 2) => (v == null ? '—' : `${v > 0 ? '+' : ''}${fmtNum(v, d)}`);
const stonePcs = (g: CostGroup) => g.rows.filter((x) => x.section === 'COMPONENT' && x.pcsPerPc != null).reduce((t, x) => t + x.pcsPerPc!, 0);
const mainLabour = (g: CostGroup) => g.rows.filter((x) => x.section === 'LABOUR' && x.amountPerPc != null).sort((a, b) => b.amountPerPc! - a.amountPerPc!)[0];
const chipClass = 'inline-flex items-center gap-1 h-8 px-2.5 border border-slate-300 rounded-md bg-white text-sm text-slate-700 hover:border-slate-400';

// ---------- filter chips ----------

function useOutside(close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && close();
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [close]);
  return ref;
}

function ChipSelect<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; name: string }[]; onChange: (v: T) => void }) {
  return (
    <label className={chipClass}>
      <b className="font-semibold">{label}:</b>
      <select value={String(value)} onChange={(e) => onChange(options.find((o) => String(o.id) === e.target.value)!.id)} className="bg-transparent outline-none max-w-[16rem] truncate">
        {options.map((o) => <option key={String(o.id)} value={String(o.id)}>{o.name}</option>)}
      </select>
    </label>
  );
}

function ChipMulti<T extends string | number>({ label, options, value, onChange }: { label: string; options: { id: T; name: string }[]; value: T[]; onChange: (v: T[]) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useOutside(() => setOpen(false));
  const text = value.length === 0 ? `All (${options.length})` : value.length === 1 ? (options.find((o) => o.id === value[0])?.name ?? '1 selected') : `${value.length} selected`;
  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen(!open)} className={chipClass}>
        <b className="font-semibold">{label}:</b> <span className="max-w-[10rem] truncate">{text}</span>
      </button>
      {open && (
        <div className="absolute z-40 mt-1 w-64 max-h-72 overflow-auto bg-white border border-slate-200 rounded-lg shadow-lg p-1.5 text-sm">
          <button type="button" onClick={() => onChange([])} className="w-full text-left px-2 py-1 rounded text-blue-700 hover:bg-slate-50">All</button>
          {options.map((o) => (
            <label key={String(o.id)} className="flex items-center gap-2 px-2 py-1 rounded hover:bg-slate-50 cursor-pointer">
              <input type="checkbox" className="accent-blue-600" checked={value.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((v) => v !== o.id))} />
              <span className="truncate">{o.name}</span>
            </label>
          ))}
          {options.length === 0 && <p className="px-2 py-1 text-slate-400">None in the data</p>}
        </div>
      )}
    </div>
  );
}

function PeriodChips({ value, onChange }: { value: Period; onChange: (p: Period) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useOutside(() => setOpen(false));
  const years: FyChoice[] = [...Array.from({ length: 6 }, (_, i) => currentFy() - i), CUSTOM];
  const asDate = (s: string, end: boolean) => {
    if (s.length > 7) return s;
    const [y, m] = s.split('-').map(Number);
    return end ? `${s}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}` : `${s}-01`;
  };
  return (
    <>
      <ChipSelect<string>
        label="FY"
        value={String(value.fy)}
        options={years.map((y) => ({ id: String(y), name: y === CUSTOM ? 'Custom' : fyLabel(y).replace('FY ', '') }))}
        onChange={(v) => onChange(v === CUSTOM ? { fy: CUSTOM, from: asDate(value.from, false), to: asDate(value.to, true) } : fyPeriod(Number(v)))}
      />
      <div className="relative" ref={ref}>
        <button type="button" onClick={() => setOpen(!open)} className={chipClass}>
          <b className="font-semibold">Date:</b> {periodLabel(asDate(value.from, false))} – {periodLabel(asDate(value.to, true))}
        </button>
        {open && (
          <div className="absolute z-40 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg p-3 text-sm flex gap-2">
            {(['from', 'to'] as const).map((k) => (
              <label key={k}>
                <span className="block text-xs text-slate-500">{k === 'from' ? 'From' : 'To'}</span>
                <input
                  type="date"
                  value={asDate(value[k], k === 'to')}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (!v) return;
                    const from = k === 'from' ? v : asDate(value.from, false);
                    const to = k === 'to' ? v : asDate(value.to, true);
                    onChange({ fy: CUSTOM, from: from > to ? to : from, to: to < from ? from : to });
                  }}
                  className="border border-slate-300 rounded px-2 py-1"
                />
              </label>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

function StatCard({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'green' | 'red' | 'blue' }) {
  const top = tone === 'green' ? 'border-t-emerald-600' : tone === 'red' ? 'border-t-red-600' : tone === 'blue' ? 'border-t-blue-600' : 'border-t-slate-300';
  return (
    <div className={`bg-white rounded-lg border border-slate-200 border-t-[3px] ${top} px-3.5 py-2.5`}>
      <div className="text-xs text-slate-600">{label}</div>
      <div className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">{value}</div>
      {sub && <div className="text-xs text-slate-500 mt-0.5 truncate">{sub}</div>}
    </div>
  );
}

function RawTable({ title, rows }: { title: string; rows: Record<string, unknown>[] }) {
  const cols = rows.length ? Object.keys(rows[0]) : [];
  return (
    <div>
      <h3 className="text-xs font-semibold text-slate-500 uppercase mb-1">{title} ({rows.length})</h3>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-400">None</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="text-xs">
            <thead className="text-slate-500">
              <tr>{cols.map((c) => <th key={c} className="text-left font-medium pr-3 pb-1 whitespace-nowrap">{c.replace(/_/g, ' ')}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r, i) => (
                <tr key={i}>
                  {cols.map((c) => (
                    <td key={c} className={`pr-3 py-0.5 whitespace-nowrap ${typeof r[c] === 'number' ? 'text-right tabular-nums' : ''}`}>
                      {r[c] == null ? <span className="text-slate-300">—</span> : typeof r[c] === 'number' ? fmtNum(r[c] as number, 4) : String(r[c])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------- page ----------

export default function SkuComparisonPage() {
  const session = useSession().data;
  const [draft, setDraft] = useState<Filters>(initialFilters);
  const [applied, setApplied] = useState<Filters>(initialFilters);
  const [moreOpen, setMoreOpen] = useState(false);
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(applied);

  const [tab, setTab] = useState<Tab>('inter');
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  // Tab 1
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [compareOnly, setCompareOnly] = useState(false);
  const [closed, setClosed] = useState<Set<Section>>(new Set());
  // Tab 2
  const [intraFactory, setIntraFactory] = useState<number | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [showCompare, setShowCompare] = useState(false);
  const [openInvoice, setOpenInvoice] = useState<number | null>(null);
  const [lineId, setLineId] = useState<number | null>(null);

  const params = useMemo(() => {
    const f = applied;
    const p = new URLSearchParams({
      from: f.period.from,
      to: f.period.to,
      jobCategory: f.jobCategory,
      sharedOnly: f.sharedOnly ? '1' : '0',
      variationOnly: f.variationOnly ? '1' : '0',
      exMetal: f.exMetal ? '1' : '0',
      threshold: String(f.threshold),
    });
    const put = (k: string, v: (string | number)[]) => v.length && p.set(k, v.join(','));
    put('companies', f.companies);
    put('factories', f.factories);
    put('categories', f.categories);
    put('subCategories', f.subCategories);
    put('metalTypes', f.metalTypes);
    put('purities', f.purities);
    put('currencies', f.currencies);
    return p;
  }, [applied]);
  const listParams = useMemo(() => {
    const p = new URLSearchParams(params);
    if (applied.sku.trim()) p.set('sku', applied.sku.trim());
    return p.toString();
  }, [params, applied.sku]);
  const skuParam = (extra: Record<string, string> = {}) => {
    const p = new URLSearchParams(params);
    p.set('sku', selected ?? '');
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    return p.toString();
  };

  const list = useQuery({
    queryKey: ['sku-list', listParams],
    queryFn: () => getJson<ListResponse>(`/api/reports/sku-comparison?${listParams}`),
    enabled: !!session,
    placeholderData: keepPreviousData,
  });
  const inter = useQuery({
    queryKey: ['sku-inter', selected, params.toString()],
    queryFn: () => getJson<{ sku: string; groups: CostGroup[] }>(`/api/reports/sku-comparison/inter?${skuParam()}`),
    enabled: !!selected,
  });
  const intra = useQuery({
    queryKey: ['sku-intra', selected, intraFactory, params.toString()],
    queryFn: () => getJson<IntraResponse>(`/api/reports/sku-comparison/intra?${skuParam({ factory: String(intraFactory) })}`),
    enabled: !!selected && tab === 'intra' && intraFactory != null,
  });
  const line = useQuery({
    queryKey: ['sku-line', lineId],
    queryFn: () => getJson<LineDetail>(`/api/reports/sku-comparison/line?invDetId=${lineId}`),
    enabled: lineId != null,
  });

  const d = list.data;
  const queryClient = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  // Reload from the ERP instead of the server's cached data; the tabs then reuse it.
  const refresh = async () => {
    setRefreshing(true);
    try {
      queryClient.setQueryData(['sku-list', listParams], await getJson<ListResponse>(`/api/reports/sku-comparison?${listParams}&refresh=1`));
      await queryClient.invalidateQueries({ queryKey: ['sku-inter'] });
      await queryClient.invalidateQueries({ queryKey: ['sku-intra'] });
    } finally {
      setRefreshing(false);
    }
  };
  const skus = useMemo(() => (d?.skus ?? []).filter((s) => !search.trim() || s.skuNos.some((x) => x.toUpperCase().includes(search.trim().toUpperCase()))), [d, search]);
  useEffect(() => {
    // Open the first SKU of the list.
    if (!selected && d?.skus.length) setSelected(d.skus[0].key);
  }, [d, selected]);
  const factoryOptions = useMemo(() => (d?.factoryOptions ?? []).filter((f) => draft.companies.length === 0 || draft.companies.includes(f.companyId)), [d, draft.companies]);
  const allGroups = useMemo(() => inter.data?.groups ?? [], [inter.data]);
  const groups = useMemo(() => (compareOnly && ticked.size >= 2 ? allGroups.filter((g) => ticked.has(g.id)) : allGroups), [allGroups, compareOnly, ticked]);
  const rowFilter = { exMetal: applied.exMetal, componentTypes: applied.componentTypes, labourTypes: applied.labourTypes };
  const matrix = useMemo(() => buildCostMatrix(groups, rowFilter), [groups, applied]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!allGroups.length) return;
    if (intraFactory == null || !allGroups.some((g) => g.factoryId === intraFactory)) setIntraFactory(allGroups.reduce((a, b) => (b.qty > a.qty ? b : a)).factoryId);
  }, [allGroups, intraFactory]);

  const openSku = (key: string) => {
    setSelected(key);
    setTicked(new Set());
    setCompareOnly(false);
    setIntraFactory(null);
    setPicked(new Set());
    setShowCompare(false);
    setOpenInvoice(null);
  };
  const apply = () => setApplied(draft);
  const reset = () => {
    setDraft(initialFilters());
    setApplied(initialFilters());
  };

  const summary = d?.skus.find((s) => s.key === selected);
  const intraData = intra.data;
  const st = intraData?.stats;
  const intraGroup = allGroups.find((g) => g.factoryId === intraFactory);
  const compareInvoices = useMemo(() => (intraData?.invoices ?? []).filter((i) => picked.has(i.invId ?? 0)), [intraData, picked]);
  const pair = useMemo(() => (compareInvoices.length === 2 ? pairDiff(compareInvoices[0], compareInvoices[1], applied.exMetal) : null), [compareInvoices, applied.exMetal]);
  const compareMatrix = useMemo(() => buildCostMatrix(compareInvoices, rowFilter), [compareInvoices, applied]); // eslint-disable-line react-hooks/exhaustive-deps
  const trend = useMemo(() => [...(intraData?.invoices ?? [])].reverse().map((i) => ({ date: i.invDt, invNo: i.invNo, total: totalOf(i, applied.exMetal) })), [intraData, applied.exMetal]);
  const avgOf = (g: CostGroup | undefined) => (g ? { labour: g.labourPerPc, other: g.chargesPerPc, total: totalOf(g, applied.exMetal) } : null);
  const avg = avgOf(intraData?.total);
  const vsAvg = (v: number | null, a: number | null | undefined) => (v == null || a == null || Math.abs(v - a) < 0.005 ? '' : v < a ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700');
  const comp = (g: CostGroup) => (applied.exMetal ? (g.componentPerPc ?? 0) - (g.metalPerPc ?? 0) : g.componentPerPc);
  const refText = (r: Ref) => (r ? `${r.invNo} · ${fmtDate(r.invDt)}` : undefined);

  const exportExcel = () => {
    if (!selected) return;
    if (tab === 'inter') {
      const extra: Record<string, string> = { format: 'xlsx' };
      if (compareOnly && ticked.size >= 2) extra.factories = groups.map((g) => g.factoryId).join(',');
      window.location.href = `/api/reports/sku-comparison/inter?${skuParam(extra)}`;
    } else if (intraFactory != null) {
      window.location.href = `/api/reports/sku-comparison/intra?${skuParam({ factory: String(intraFactory), format: 'xlsx', invoices: Array.from(picked).join(',') })}`;
    }
  };
  const exportPdf = () => {
    if (!selected) return;
    if (tab === 'inter') {
      void matrixPdf(groups, {
        title: `SKU Wise Labour Comparison — ${selected} — Inter-Factory Comparison`,
        subtitle: `${[...(summary?.productTypes ?? []), ...(summary?.metalTypes ?? []), ...(summary?.purities ?? [])].join(' · ')} · values per single piece, USD${applied.exMetal ? ' · totals exclude metal' : ''}`,
        columns: 'factory',
        file: `sku-${selected}-inter-factory`,
        exMetal: applied.exMetal,
      });
    } else if (intraData) {
      void intraPdf(intraData, { title: `SKU ${selected} | ${intraGroup?.company ?? ''} › ${intraGroup?.factory ?? ''} — Intra-Factory Price Variation`, file: `sku-${selected}-intra-factory`, exMetal: applied.exMetal, compare: compareInvoices });
    }
  };

  const filterBar = (
    <div className="bg-white rounded-lg border border-slate-200 px-4 py-3 space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        {tab === 'intra' && (
          <>
            <ChipSelect<string> label="SKU" value={selected ?? ''} options={[...(selected && !d?.skus.some((s) => s.key === selected) ? [{ id: selected, name: selected }] : []), ...(d?.skus ?? []).map((s) => ({ id: s.key, name: `${s.key} · ${s.productTypes.join('/')}` }))]} onChange={(v) => openSku(v)} />
            <ChipSelect<number> label="Factory" value={intraFactory ?? 0} options={allGroups.map((g) => ({ id: g.factoryId, name: `${g.company} › ${g.factory}` }))} onChange={(v) => { setIntraFactory(v); setPicked(new Set()); setShowCompare(false); setOpenInvoice(null); }} />
          </>
        )}
        <PeriodChips value={draft.period} onChange={(p) => set('period', p)} />
        {tab === 'inter' && (
          <>
            <ChipMulti label="Company" options={d?.companyOptions ?? []} value={draft.companies} onChange={(v) => setDraft((x) => ({ ...x, companies: v, factories: x.factories.filter((f) => (d?.factoryOptions ?? []).some((o) => o.id === f && (v.length === 0 || v.includes(o.companyId)))) }))} />
            <ChipMulti label="Factory" options={factoryOptions} value={draft.factories} onChange={(v) => set('factories', v)} />
            <ChipMulti label="Category" options={(d?.options.categories ?? []).map((x) => ({ id: x, name: x }))} value={draft.categories} onChange={(v) => set('categories', v)} />
            <ChipMulti label="Metal" options={METAL_TYPES.map((t) => ({ id: t.code as string, name: t.label }))} value={draft.metalTypes} onChange={(v) => set('metalTypes', v)} />
          </>
        )}
        <ChipMulti label="Currency" options={(d?.options.currencies ?? []).map((x) => ({ id: x, name: x }))} value={draft.currencies} onChange={(v) => set('currencies', v)} />
        {tab === 'intra' && (
          <label className={chipClass}>
            <b className="font-semibold">Variation threshold:</b>
            <input type="number" min={0} max={100} step={0.5} value={draft.threshold} onChange={(e) => set('threshold', Number(e.target.value))} className="w-12 outline-none bg-transparent" />%
          </label>
        )}
        <button type="button" onClick={() => setMoreOpen(!moreOpen)} className={chipClass}>
          More filters <ChevronDownIcon className={`h-3.5 w-3.5 transition-transform ${moreOpen ? 'rotate-180' : ''}`} />
        </button>
        <div className="ml-auto flex items-center gap-2">
          {list.isFetching && !refreshing ? <span className="text-xs text-slate-400">Loading…</span> : <DataAsOf loadedAt={d?.loadedAt} onRefresh={refresh} refreshing={refreshing} />}
          <button onClick={reset} className="h-9 px-3 text-sm text-slate-600 hover:text-slate-900">Reset</button>
          <button onClick={apply} className={`h-9 px-5 rounded-md text-sm font-semibold text-white ${dirty ? 'bg-blue-600 hover:bg-blue-700 ring-2 ring-blue-200' : 'bg-blue-600 hover:bg-blue-700'}`}>Apply</button>
        </div>
      </div>
      {moreOpen && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {tab === 'intra' && (
            <>
              <ChipMulti label="Company" options={d?.companyOptions ?? []} value={draft.companies} onChange={(v) => set('companies', v)} />
              <ChipMulti label="Category" options={(d?.options.categories ?? []).map((x) => ({ id: x, name: x }))} value={draft.categories} onChange={(v) => set('categories', v)} />
              <ChipMulti label="Metal" options={METAL_TYPES.map((t) => ({ id: t.code as string, name: t.label }))} value={draft.metalTypes} onChange={(v) => set('metalTypes', v)} />
            </>
          )}
          <label className={chipClass}>
            <b className="font-semibold">SKU code:</b>
            <input value={draft.sku} onChange={(e) => set('sku', e.target.value)} onKeyDown={(e) => e.key === 'Enter' && apply()} placeholder="any" className="w-28 outline-none bg-transparent" />
          </label>
          <ChipMulti label="Subcategory" options={(d?.options.subCategories ?? []).map((x) => ({ id: x, name: x }))} value={draft.subCategories} onChange={(v) => set('subCategories', v)} />
          <ChipMulti label="Purity" options={(d?.options.purities ?? []).map((x) => ({ id: x, name: x }))} value={draft.purities} onChange={(v) => set('purities', v)} />
          <ChipMulti label="Component type" options={(d?.options.componentTypes ?? []).map((x) => ({ id: x, name: x }))} value={draft.componentTypes} onChange={(v) => set('componentTypes', v)} />
          <ChipMulti label="Labour type" options={(d?.options.labourTypes ?? []).map((x) => ({ id: x, name: x }))} value={draft.labourTypes} onChange={(v) => set('labourTypes', v)} />
          <ChipSelect<string> label="Job category" value={draft.jobCategory} options={[{ id: 'Normal', name: 'Normal' }, { id: 'all', name: 'All (incl. repairs)' }]} onChange={(v) => set('jobCategory', v)} />
          {tab === 'inter' && (
            <label className={chipClass}>
              <b className="font-semibold">Variation threshold:</b>
              <input type="number" min={0} max={100} step={0.5} value={draft.threshold} onChange={(e) => set('threshold', Number(e.target.value))} className="w-12 outline-none bg-transparent" />%
            </label>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-slate-700">
        <label className="flex items-center gap-2"><input type="checkbox" className="accent-blue-600 h-4 w-4" checked={draft.sharedOnly} onChange={(e) => set('sharedOnly', e.target.checked)} /> Shared SKUs only</label>
        <label className="flex items-center gap-2"><input type="checkbox" className="accent-blue-600 h-4 w-4" checked={draft.variationOnly} onChange={(e) => set('variationOnly', e.target.checked)} /> SKUs with price variations only (&gt;{draft.threshold}%)</label>
        <label className="flex items-center gap-2" title="Metal is valued at the market rate on each invoice, so the gold price on the invoice date moves it — leave it out to compare what the factory charges.">
          <input type="checkbox" className="accent-blue-600 h-4 w-4" checked={draft.exMetal} onChange={(e) => set('exMetal', e.target.checked)} /> Show cost excluding metal
        </label>
        {dirty && <span className="text-xs text-blue-700">Changes not applied yet — press Apply</span>}
      </div>
    </div>
  );

  return (
    <div className="space-y-4 max-w-[100rem]">
      <div className="flex items-start justify-between gap-3">
        <h1 className="text-2xl font-bold text-slate-900">SKU Wise Labour Comparison</h1>
        <div className="flex gap-2">
          <button onClick={exportExcel} disabled={!selected} className="h-10 px-4 rounded-md border border-emerald-700 text-emerald-700 text-sm font-semibold hover:bg-emerald-50 disabled:opacity-40">Export Excel</button>
          <button onClick={exportPdf} disabled={!selected} className="h-10 px-4 rounded-md border border-red-700 text-red-700 text-sm font-semibold hover:bg-red-50 disabled:opacity-40">Export PDF</button>
        </div>
      </div>
      <div className="flex border-b-2 border-slate-200">
        {(['inter', 'intra'] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`-mb-0.5 px-4 py-2 text-sm font-medium border-b-2 ${tab === t ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>
            {t === 'inter' ? 'Inter-Factory Comparison' : 'Intra-Factory Price Variation'}
          </button>
        ))}
      </div>

      {filterBar}
      {list.isError && <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm">{(list.error as Error).message}</div>}
      {d && (d.excluded.zeroQty > 0 || d.excluded.unknownCurrency > 0) && (
        <p className="text-xs text-slate-500 -mt-2">
          {d.excluded.zeroQty > 0 && `${d.excluded.zeroQty} invoice lines with no quantity left out. `}
          {d.excluded.unknownCurrency > 0 && `${d.excluded.unknownCurrency} lines in another currency have no exchange rate — shown without amounts.`}
        </p>
      )}

      {/* ---------- Tab 1 ---------- */}
      {tab === 'inter' && (
        <div className="grid grid-cols-1 lg:grid-cols-[17rem_minmax(0,1fr)] gap-4 items-start">
          <aside className="bg-white rounded-lg border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 font-semibold text-sm">{applied.sharedOnly ? 'Shared SKUs' : 'SKUs'} ({skus.length})</div>
            <div className="p-3 border-b border-slate-100">
              <div className="relative">
                <MagnifyingGlassIcon className="h-4 w-4 text-slate-400 absolute left-2.5 top-2.5" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search SKU code" className="w-full h-9 pl-8 pr-2 border border-slate-300 rounded-md text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500" />
              </div>
            </div>
            <div className="max-h-[70vh] overflow-auto divide-y divide-slate-100">
              {skus.map((s) => (
                <button key={s.key} onClick={() => openSku(s.key)} className={`w-full text-left px-4 py-2.5 border-l-[3px] ${s.key === selected ? 'border-blue-600 bg-blue-50' : 'border-transparent hover:bg-slate-50'}`}>
                  <div className="font-semibold text-slate-900 text-sm flex items-center gap-1">
                    {s.key}
                    {s.specDiffers && <ExclamationTriangleIcon title="A factory's specification differs" className="h-3.5 w-3.5 text-amber-600" />}
                  </div>
                  <div className="text-xs text-slate-600 truncate">{[...s.productTypes, ...s.metalTypes, ...s.purities].join(' · ') || '—'}</div>
                  <div className="text-xs text-slate-500">
                    {s.factories} factor{s.factories === 1 ? 'y' : 'ies'} · spread {s.spreadPct == null ? '—' : `${fmtNum(s.spreadPct, 2)}%`}
                  </div>
                </button>
              ))}
              {d && skus.length === 0 && <p className="px-4 py-6 text-sm text-slate-500 text-center">No SKUs{applied.sharedOnly ? ' — try turning off “Shared SKUs only”' : ''}.</p>}
            </div>
          </aside>

          <div className="space-y-4 min-w-0">
            {!selected ? (
              <div className="bg-white rounded-lg border border-slate-200 p-8 text-center text-slate-500 text-sm">Pick a SKU on the left.</div>
            ) : (
              <section className="bg-white rounded-lg border border-slate-200 min-w-0">
                <header className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 border-b border-slate-200">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">
                      {selected}
                      {summary?.productTypes.length ? <span className="font-semibold"> · {summary.productTypes.join(' / ')}</span> : null}
                    </h2>
                    <p className="text-sm text-slate-500">
                      {[summary?.categories.filter((c) => !summary.productTypes.includes(c)).join(', '), summary?.metalTypes.join('/'), summary?.purities.join('/')].filter(Boolean).join(' · ')}
                      {summary && summary.skuNos.length > 1 && ` · Matched SKU numbers: ${summary.skuNos.join(', ')}`} · Values per single piece, USD
                      {applied.exMetal && ' · totals exclude metal'}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setCompareOnly(!compareOnly)}
                      disabled={ticked.size < 2 && !compareOnly}
                      className={`h-9 px-3 rounded-md border text-sm font-semibold ${compareOnly ? 'bg-blue-600 border-blue-600 text-white' : 'border-blue-600 text-blue-700 hover:bg-blue-50'} disabled:opacity-40`}
                      title="Tick factories in the column headers, then compare only those"
                    >
                      {compareOnly ? 'Show all factories' : `Compare selected (${ticked.size})`}
                    </button>
                    <button onClick={() => setClosed(closed.size ? new Set() : new Set<Section>(['COMPONENT', 'LABOUR', 'CHARGE']))} className="h-9 px-3 rounded-md border border-slate-300 text-sm text-slate-700 hover:bg-slate-50">
                      {closed.size ? 'Expand all' : 'Collapse all'}
                    </button>
                  </div>
                </header>
                {inter.isLoading && <p className="p-4 text-sm text-slate-500">Loading…</p>}
                {inter.isError && <p className="p-4 text-sm text-red-700">{(inter.error as Error).message}</p>}
                {inter.data && (
                  <CostMatrixTable
                    m={matrix}
                    columns="factory"
                    closed={closed}
                    onToggleSection={(s) => setClosed((c) => { const x = new Set(c); if (x.has(s)) x.delete(s); else x.add(s); return x; })}
                    selected={ticked}
                    onToggleColumn={(id) => setTicked((t) => { const x = new Set(t); if (x.has(id)) x.delete(id); else x.add(id); return x; })}
                    onOpenColumn={(i) => { setIntraFactory(groups[i].factoryId); setPicked(new Set()); setShowCompare(false); setTab('intra'); }}
                  />
                )}
              </section>
            )}

            {inter.data && groups.length > 1 && (
              <section className="bg-white rounded-lg border border-slate-200 p-4">
                <h3 className="font-semibold text-sm text-slate-900">Why the costs differ</h3>
                <p className="text-xs text-slate-500 mb-3">Each factory against the lowest comparable total. A lower total is not a better price when the specification differs or the component cost is incomplete.</p>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 text-sm">
                  {groups.map((g, i) => {
                    if (i === matrix.bestTotal) return <div key={g.id} className="rounded-md border border-emerald-200 bg-emerald-50 p-3"><b>{g.company} › {g.factory}</b> — lowest total cost per piece.</div>;
                    const why = explainDifference(matrix, i);
                    return (
                      <div key={g.id} className={`rounded-md border p-3 ${g.specDiffers.length || matrix.incomplete[i] ? 'border-amber-300 bg-amber-50' : 'border-slate-200'}`}>
                        <div className="font-semibold">
                          {g.company} › {g.factory}
                          {matrix.diffAmount[i] != null && <span className="text-red-700 font-normal"> {signed(matrix.diffAmount[i])}/pc ({signed(matrix.diffPct[i])}%)</span>}
                        </div>
                        {g.specDiffers.length > 0 && <p className="text-amber-800 text-xs mt-1">Not like-for-like: {g.specDiffers.join('; ')}</p>}
                        {matrix.incomplete[i] && <p className="text-amber-800 text-xs mt-1">Component cost incomplete in the ERP — total not compared.</p>}
                        <ul className="mt-1 list-disc pl-4 text-slate-700 text-xs space-y-0.5">{why.length ? why.map((w) => <li key={w}>{w}</li>) : <li>No single row explains it.</li>}</ul>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        </div>
      )}

      {/* ---------- Tab 2 ---------- */}
      {tab === 'intra' && (
        <div className="space-y-4">
          {!selected && <div className="bg-white rounded-lg border border-slate-200 p-8 text-center text-slate-500 text-sm">Pick a SKU in the filter above.</div>}
          {(intra.isLoading || inter.isLoading) && <p className="text-sm text-slate-500">Loading…</p>}
          {intra.isError && <p className="text-sm text-red-700">{(intra.error as Error).message}</p>}
          {st && intraData && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-3">
                <StatCard tone="green" label="Lowest cost / pc" value={n(st.lowest)} sub={refText(intraData.refs.lowest)} />
                <StatCard tone="red" label="Highest cost / pc" value={n(st.highest)} sub={refText(intraData.refs.highest)} />
                <StatCard tone="blue" label="Weighted avg / pc" value={n(st.weightedAverage)} sub="Quantity-weighted" />
                <StatCard tone="blue" label="Latest cost / pc" value={n(st.latest)} sub={refText(intraData.refs.latest)} />
                <StatCard label="Difference" value={n(st.differenceAmount)} sub="Highest − lowest" />
                <StatCard label="Difference %" value={st.differencePct == null ? '—' : `${fmtNum(st.differencePct, 2)}%`} sub={st.differencePct != null && st.differencePct > applied.threshold ? `Above the ${applied.threshold}% threshold` : 'Of lowest'} />
                <StatCard label="Invoices" value={st.invoices ?? 0} sub="In selected period" />
                <StatCard label="Total pcs" value={fmtNum(st.qty, 0)} sub="Invoiced, deleted invoices excluded" />
              </div>

              <section className="bg-white rounded-lg border border-slate-200 p-4">
                <h3 className="font-semibold text-slate-900">
                  {st.differencePct != null && st.invoices! > 1 ? `Total cost per piece varies ${fmtNum(st.differencePct, 2)}% between the lowest and highest invoice` : 'Total cost per piece by invoice'}
                  <span className="ml-2 text-xs font-normal text-slate-500">By invoice date · USD per piece{applied.exMetal ? ' · excl. metal' : ''}</span>
                </h3>
                <div className="h-64 mt-2">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={trend} margin={{ top: 20, right: 30, left: 10, bottom: 0 }}>
                      <CartesianGrid vertical={false} stroke="#e2e8f0" />
                      <XAxis dataKey="date" tickFormatter={(v: string) => fmtDate(v).slice(0, 6)} tick={{ fontSize: 12, fill: '#475569' }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 12, fill: '#475569' }} width={60} axisLine={false} tickLine={false} domain={['auto', 'auto']} tickFormatter={(v: number) => fmtNum(v, 0)} />
                      <Tooltip labelFormatter={(v, p) => `${fmtDate(String(v))} · ${p?.[0]?.payload?.invNo ?? ''}`} formatter={(v) => [fmtNum(Number(v), 2), 'Total / pc']} />
                      {st.weightedAverage != null && (
                        <ReferenceLine y={st.weightedAverage} stroke="#64748b" strokeDasharray="5 4" label={{ value: `Weighted avg ${fmtNum(st.weightedAverage, 2)}`, position: 'insideBottomRight', fill: '#475569', fontSize: 12 }} />
                      )}
                      <Line type="linear" dataKey="total" stroke="#2563eb" strokeWidth={2} dot={{ r: 4, fill: '#2563eb' }} isAnimationActive={false} connectNulls />
                      {intraData.refs.highest && st.highest != null && st.highest !== st.lowest && (
                        <ReferenceDot x={intraData.refs.highest.invDt!} y={st.highest} r={6} fill="#dc2626" stroke="none" label={{ value: `${fmtNum(st.highest, 2)} highest`, position: 'right', fill: '#b91c1c', fontSize: 12, fontWeight: 600 }} />
                      )}
                      {intraData.refs.lowest && st.lowest != null && (
                        <ReferenceDot x={intraData.refs.lowest.invDt!} y={st.lowest} r={6} fill="#16a34a" stroke="none" label={{ value: `${fmtNum(st.lowest, 2)} lowest`, position: 'bottom', fill: '#15803d', fontSize: 12, fontWeight: 600 }} />
                      )}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </section>

              <section className="bg-white rounded-lg border border-slate-200">
                <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="flex items-baseline gap-3">
                    <h3 className="font-semibold text-slate-900">Invoices ({intraData.invoices.length})</h3>
                    <span className="text-xs text-slate-500">Per-piece values · green = below weighted average, red = above · click an invoice for its items</span>
                  </div>
                  <button
                    onClick={() => setShowCompare(true)}
                    disabled={picked.size < 2}
                    className="h-9 px-3 rounded-md border border-blue-600 text-blue-700 text-sm font-semibold hover:bg-blue-50 disabled:opacity-40"
                  >
                    Compare selected invoices ({picked.size})
                  </button>
                </header>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-100 text-xs text-slate-600">
                      <tr className="h-9">
                        <th className="px-3 text-left font-medium w-10">Sel</th>
                        <th className="text-left font-medium">Invoice no</th>
                        <th className="text-left font-medium">Date</th>
                        <th className="text-right font-medium px-2">Qty</th>
                        <th className="text-right font-medium px-2">Avg wt / pc</th>
                        <th className="text-right font-medium px-2">Comp pcs / pc</th>
                        <th className="text-right font-medium px-2">Comp cost / pc</th>
                        <th className="text-right font-medium px-2">Labour rate</th>
                        <th className="text-right font-medium px-2">Labour / pc</th>
                        <th className="text-right font-medium px-2">Chart labour / pc</th>
                        <th className="text-right font-medium px-2">Other / pc</th>
                        <th className="text-right font-medium px-3">Total / pc</th>
                      </tr>
                    </thead>
                    <tbody>
                      {intraData.invoices.map((inv) => {
                        const lab = mainLabour(inv);
                        return (
                          <Fragment key={inv.id}>
                            <tr className={`h-10 border-b border-slate-100 ${openInvoice === inv.invId ? 'bg-blue-50/50' : ''}`}>
                              <td className="px-3">
                                <input type="checkbox" className="accent-blue-600 h-4 w-4" checked={picked.has(inv.invId!)} onChange={() => setPicked((p) => { const x = new Set(p); if (x.has(inv.invId!)) x.delete(inv.invId!); else x.add(inv.invId!); return x; })} />
                              </td>
                              <td>
                                <button onClick={() => setOpenInvoice(openInvoice === inv.invId ? null : inv.invId)} className="text-blue-700 underline underline-offset-2">{inv.invNo}</button>
                              </td>
                              <td>{fmtDate(inv.invDt)}</td>
                              <td className="text-right tabular-nums px-2">{fmtNum(inv.qty, 0)}</td>
                              <td className="text-right tabular-nums px-2">{fmtNum(inv.metalGramsPerPc, 3)}</td>
                              <td className="text-right tabular-nums px-2">{stonePcs(inv) ? fmtNum(stonePcs(inv), 2) : n(null)}</td>
                              <td className="text-right tabular-nums px-2">{n(comp(inv))}{inv.rows.some((r) => r.section === 'COMPONENT' && !r.complete) && <span className="text-amber-600" title="Some components have no price in the ERP">*</span>}</td>
                              <td className="text-right tabular-nums px-2 whitespace-nowrap">{lab?.rate != null ? `${fmtNum(lab.rate, 2)} ${(lab.basis ?? '').replace('per ', '/ ')}` : n(null)}</td>
                              <td className={`text-right tabular-nums px-2 font-semibold ${vsAvg(inv.labourPerPc, avg?.labour)}`}>{n(inv.labourPerPc)}</td>
                              <td className="text-right tabular-nums px-2">{n(inv.chartPerPc)}</td>
                              <td className={`text-right tabular-nums px-2 ${vsAvg(inv.chargesPerPc, avg?.other)}`}>{n(inv.chargesPerPc)}</td>
                              <td className={`text-right tabular-nums px-3 font-semibold ${vsAvg(totalOf(inv, applied.exMetal), avg?.total)}`}>{n(totalOf(inv, applied.exMetal))}</td>
                            </tr>
                            {openInvoice === inv.invId &&
                              inv.items.map((it) => (
                                <tr key={it.id} className="h-8 bg-slate-50 text-xs border-b border-slate-100">
                                  <td />
                                  <td colSpan={2} className="pl-4">
                                    <button onClick={() => setLineId(it.invDetId)} className="text-blue-700 hover:underline">{it.jewNo}</button>
                                    <span className="text-slate-400"> {it.skuNo}{it.bagNo ? ` · ${it.bagNo}` : ''}</span>
                                  </td>
                                  <td className="text-right tabular-nums px-2">{fmtNum(it.qty, 0)}</td>
                                  <td className="text-right tabular-nums px-2">{fmtNum(it.metalGramsPerPc, 3)}</td>
                                  <td className="text-right tabular-nums px-2">{stonePcs(it) ? fmtNum(stonePcs(it), 2) : '—'}</td>
                                  <td className="text-right tabular-nums px-2">{n(comp(it))}</td>
                                  <td />
                                  <td className="text-right tabular-nums px-2">{n(it.labourPerPc)}</td>
                                  <td className="text-right tabular-nums px-2">{n(it.chartPerPc)}</td>
                                  <td className="text-right tabular-nums px-2">{n(it.chargesPerPc)}</td>
                                  <td className="text-right tabular-nums px-3">{n(totalOf(it, applied.exMetal))}</td>
                                </tr>
                              ))}
                          </Fragment>
                        );
                      })}
                      <tr className="h-10 bg-slate-100 font-bold">
                        <td />
                        <td colSpan={2}>Weighted avg</td>
                        <td className="text-right tabular-nums px-2">{fmtNum(intraData.total.qty, 0)}</td>
                        <td className="text-right tabular-nums px-2">{fmtNum(intraData.total.metalGramsPerPc, 3)}</td>
                        <td className="text-right tabular-nums px-2">{stonePcs(intraData.total) ? fmtNum(stonePcs(intraData.total), 2) : '—'}</td>
                        <td className="text-right tabular-nums px-2">{n(comp(intraData.total))}</td>
                        <td className="text-right tabular-nums px-2 whitespace-nowrap">{(() => { const l = mainLabour(intraData.total); return l?.rate != null ? `${fmtNum(l.rate, 2)} ${(l.basis ?? '').replace('per ', '/ ')}` : '—'; })()}</td>
                        <td className="text-right tabular-nums px-2">{n(intraData.total.labourPerPc)}</td>
                        <td className="text-right tabular-nums px-2">{n(intraData.total.chartPerPc)}</td>
                        <td className="text-right tabular-nums px-2">{n(intraData.total.chargesPerPc)}</td>
                        <td className="text-right tabular-nums px-3">{n(totalOf(intraData.total, applied.exMetal))}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>

              {showCompare && pair && (
                <section className="bg-white rounded-lg border border-slate-200">
                  <header className="px-4 pt-3 pb-2 flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-semibold text-slate-900">
                        {pair.dearer.invNo} costs {fmtNum(pair.difference ?? 0, 2)} more per piece than {pair.cheaper.invNo}
                        {pair.differencePct != null && <span className="font-normal text-slate-500"> (+{fmtNum(pair.differencePct, 2)}%)</span>}
                      </h3>
                      <div className="flex flex-wrap gap-2 mt-2">
                        {pair.chips.map((c) => (
                          <span key={c.text} className={`px-2.5 py-0.5 rounded-full text-xs ${c.amount > 0 ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>
                            {c.text}: {signed(c.amount)}
                          </span>
                        ))}
                        {pair.incomplete && <span className="px-2.5 py-0.5 rounded-full text-xs bg-amber-50 text-amber-800">Component cost incomplete in the ERP</span>}
                      </div>
                    </div>
                    <button onClick={() => setShowCompare(false)} className="text-slate-400 hover:text-slate-700"><XMarkIcon className="h-5 w-5" /></button>
                  </header>
                  <table className="text-sm">
                    <thead className="bg-slate-100 text-xs text-slate-600">
                      <tr className="h-9">
                        <th className="text-left font-medium px-3 w-80">Line (per piece)</th>
                        <th className="text-right font-medium px-3 w-40">{pair.cheaper.invNo} · {fmtDate(pair.cheaper.invDt).slice(0, 6)}</th>
                        <th className="text-right font-medium px-3 w-40">{pair.dearer.invNo} · {fmtDate(pair.dearer.invDt).slice(0, 6)}</th>
                        <th className="text-right font-medium px-3 w-36">Difference</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pair.lines.map((l, k) => (
                        <tr key={k} className={`h-9 border-b border-slate-100 ${l.kind !== 'row' ? 'font-semibold' : ''} ${l.kind === 'total' ? 'bg-blue-50' : ''}`}>
                          <td className="px-3">{l.label}</td>
                          <td className="px-3 text-right tabular-nums">{n(l.a)}</td>
                          <td className="px-3 text-right tabular-nums">{n(l.b)}</td>
                          <td className={`px-3 text-right tabular-nums ${l.diff && Math.abs(l.diff) >= 0.005 ? (l.diff > 0 ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700') : ''}`}>
                            {l.diff == null ? '—' : l.kind === 'total' && pair.differencePct != null ? `${signed(l.diff)} · ${signed(pair.differencePct)}%` : Math.abs(l.diff) < 0.005 ? '0.00' : signed(l.diff)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="px-4 py-2 text-xs text-slate-500">Values per piece, USD{applied.exMetal ? ', metal excluded' : ''} · click an invoice number above to see its items and ERP rows</p>
                </section>
              )}
              {showCompare && compareInvoices.length > 2 && (
                <section className="bg-white rounded-lg border border-slate-200">
                  <header className="px-4 py-3 flex items-center justify-between">
                    <h3 className="font-semibold text-slate-900">Selected invoices side by side ({compareInvoices.length})</h3>
                    <button onClick={() => setShowCompare(false)} className="text-slate-400 hover:text-slate-700"><XMarkIcon className="h-5 w-5" /></button>
                  </header>
                  <CostMatrixTable m={compareMatrix} columns="invoice" closed={closed} onToggleSection={(s) => setClosed((c) => { const x = new Set(c); if (x.has(s)) x.delete(s); else x.add(s); return x; })} />
                </section>
              )}
            </>
          )}
        </div>
      )}

      {/* Last drill-down level: an invoice line as in the ERP */}
      {lineId != null && (
        <div className="fixed inset-0 z-50 bg-slate-900/30 flex justify-end" onClick={() => setLineId(null)}>
          <div className="w-full max-w-4xl h-full overflow-auto bg-white shadow-xl p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <div>
                <h2 className="font-semibold text-slate-900">Invoice line — as in the ERP</h2>
                {line.data && (
                  <p className="text-sm text-slate-600">
                    {line.data.head.inv_no} · {fmtDate(line.data.head.inv_dt)} · {line.data.head.factory} · {line.data.head.jew_no} · {line.data.head.sku_no} · qty {line.data.head.qty} · amounts in {line.data.head.currency}
                    {line.data.head.currency !== 'USD' && ` (rate ${line.data.head.exchange_rate}${line.data.head.usd ? `, × ${fmtNum(line.data.head.usd, 6)} = USD` : ', no USD rate'})`}
                  </p>
                )}
              </div>
              <button onClick={() => setLineId(null)} className="text-slate-500 hover:text-slate-800"><XMarkIcon className="h-5 w-5" /></button>
            </div>
            {line.isLoading && <p className="text-sm text-slate-500">Loading…</p>}
            {line.data && (
              <>
                <p className="text-xs text-slate-500">Per piece = each amount ÷ the line quantity ({line.data.head.qty}); rate = amount ÷ the row&apos;s own quantity.</p>
                <RawTable title="Components" rows={line.data.components} />
                <RawTable title="Labour" rows={line.data.labour} />
                <RawTable title="Other charges" rows={line.data.charges} />
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
