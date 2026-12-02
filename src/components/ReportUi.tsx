'use client';

import { useEffect, useRef, useState } from 'react';
import { currentFy, fyMonthRange, fyMonths } from '@/lib/fiscalYear';
import { monthLabel } from '@/lib/labourEarnedMatrix';

// Building blocks shared by the Dashboard and the report pages.

export const inputClass = 'px-2.5 py-1.5 border border-slate-300 rounded-lg text-sm bg-white focus:ring-2 focus:ring-amber-500 focus:border-amber-500';

export async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? 'Request failed');
  return res.json();
}

export function Section({ title, sub, children, action }: { title: React.ReactNode; sub?: React.ReactNode; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="bg-white rounded-xl border border-slate-200 min-w-0">
      <header className="px-4 py-2.5 border-b border-slate-100 flex items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-slate-900 text-sm">{title}</h2>
          {sub && <p className="text-xs text-slate-500">{sub}</p>}
        </div>
        {action}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Card({ label, value, sub, swatch, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; swatch?: string; tone?: 'good' | 'bad' }) {
  const toneClass = tone === 'good' ? 'border-emerald-300 bg-emerald-50' : tone === 'bad' ? 'border-red-300 bg-red-50' : 'border-slate-200 bg-white';
  return (
    <div className={`rounded-xl border px-4 py-3 ${toneClass}`}>
      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 uppercase tracking-wide">
        {swatch && <span className="h-2.5 w-2.5 rounded-sm" style={{ background: swatch }} />}
        {label}
      </div>
      <div className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

// A dropdown of checkboxes. Nothing ticked = all.
export function MultiSelect<T extends string | number>({
  label,
  options,
  value,
  onChange,
  width = 'w-48',
}: {
  label: string;
  options: { id: T; name: string }[];
  value: T[];
  onChange: (v: T[]) => void;
  width?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const text = value.length === 0 ? `All (${options.length})` : value.length === 1 ? (options.find((o) => o.id === value[0])?.name ?? '1 selected') : `${value.length} selected`;
  return (
    <div className="relative" ref={ref}>
      <span className="block text-xs text-slate-500 mb-0.5">{label}</span>
      <button type="button" onClick={() => setOpen(!open)} className={`${inputClass} ${width} text-left truncate`}>
        {text}
      </button>
      {open && (
        <div className="absolute z-30 mt-1 w-64 max-h-72 overflow-auto bg-white border border-slate-200 rounded-lg shadow-lg p-1.5 text-sm">
          <button type="button" onClick={() => onChange([])} className="w-full text-left px-2 py-1 rounded text-amber-700 hover:bg-slate-50">
            All
          </button>
          {options.map((o) => (
            <label key={String(o.id)} className="flex items-center gap-2 px-2 py-1 rounded hover:bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                className="accent-amber-600"
                checked={value.includes(o.id)}
                onChange={(e) => onChange(e.target.checked ? [...value, o.id] : value.filter((v) => v !== o.id))}
              />
              <span className="truncate">{o.name}</span>
            </label>
          ))}
          {options.length === 0 && <p className="px-2 py-1 text-slate-400">None</p>}
        </div>
      )}
    </div>
  );
}

// ---------- Financial year / Custom period ----------

export { FY_START_MONTH, currentFy, fyMonths } from '@/lib/fiscalYear';
export const CUSTOM = 'custom' as const; // the Financial Year filter's "Custom" date range
export type FyChoice = number | typeof CUSTOM;
export interface Period {
  fy: FyChoice;
  from: string; // yyyy-mm for a financial year, yyyy-mm-dd for Custom
  to: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const fyLabel = (fy: FyChoice) => (fy === CUSTOM ? 'Custom' : `FY ${fy}-${String(fy + 1).slice(2)}`);
function monthEnd(month: string) {
  const [y, m] = month.split('-').map(Number);
  return `${month}-${pad(new Date(y, m, 0).getDate())}`;
}
export function fyPeriod(fy: number): Period {
  return { fy, ...fyMonthRange(fy) };
}
export const defaultPeriod = () => fyPeriod(currentFy());

// Financial Year (last six + Custom) with From / To months, or From / To dates for Custom.
export function PeriodFilter({ value, onChange, years = 6 }: { value: Period; onChange: (p: Period) => void; years?: number }) {
  const { fy, from, to } = value;
  const change = (v: FyChoice) => {
    if (v !== CUSTOM) return onChange(fyPeriod(v));
    // Start the custom range from the months shown so far.
    onChange({ fy: CUSTOM, from: from.length === 7 ? `${from}-01` : from, to: to.length === 7 ? monthEnd(to) : to });
  };
  const setFrom = (v: string) => v && onChange({ fy, from: v, to: v > to ? v : to });
  const setTo = (v: string) => v && onChange({ fy, to: v, from: v < from ? v : from });
  const months = fy === CUSTOM ? [] : fyMonths(fy);
  return (
    <>
      <label className="text-sm">
        <span className="block text-xs text-slate-500 mb-0.5">Financial Year</span>
        <select value={fy} onChange={(e) => change(e.target.value === CUSTOM ? CUSTOM : Number(e.target.value))} className={inputClass}>
          {Array.from({ length: years }, (_, i) => currentFy() - i).map((y) => (
            <option key={y} value={y}>{fyLabel(y)}</option>
          ))}
          <option value={CUSTOM}>Custom</option>
        </select>
      </label>
      {fy === CUSTOM ? (
        <>
          <label className="text-sm">
            <span className="block text-xs text-slate-500 mb-0.5">From Date</span>
            <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={inputClass} />
          </label>
          <label className="text-sm">
            <span className="block text-xs text-slate-500 mb-0.5">To Date</span>
            <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={inputClass} />
          </label>
        </>
      ) : (
        <>
          <label className="text-sm">
            <span className="block text-xs text-slate-500 mb-0.5">From Month</span>
            <select value={from} onChange={(e) => setFrom(e.target.value)} className={inputClass}>
              {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
          </label>
          <label className="text-sm">
            <span className="block text-xs text-slate-500 mb-0.5">To Month</span>
            <select value={to} onChange={(e) => setTo(e.target.value)} className={inputClass}>
              {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
          </label>
        </>
      )}
    </>
  );
}

// "Data as of 14:05 · Refresh" — report data is served from the server's memory
// (src/lib/swrCache.ts); Refresh reloads it from the ERP.
export function DataAsOf({ loadedAt, onRefresh, refreshing }: { loadedAt: number | undefined; onRefresh: () => void; refreshing: boolean }) {
  if (!loadedAt) return null;
  const at = new Date(loadedAt);
  const time = at.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  const day = at.toDateString() === new Date().toDateString() ? '' : ` ${at.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}`;
  return (
    <span className="text-xs text-slate-500 whitespace-nowrap">
      Data as of {time}
      {day} ·{' '}
      <button type="button" onClick={onRefresh} disabled={refreshing} className="text-blue-700 hover:underline disabled:text-slate-400">
        {refreshing ? 'Refreshing…' : 'Refresh'}
      </button>
    </span>
  );
}
