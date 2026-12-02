'use client';

import { Fragment, useState } from 'react';
import { ChevronDownIcon, ChevronRightIcon, ExclamationTriangleIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { fmtDate, fmtNum } from '@/lib/format';
import type { CostGroup, CostRow, Section } from '@/lib/skuCost';
import type { CostMatrix, Tone } from '@/lib/skuMatrix';

// The SKU comparison matrix (Tab 1 layout, also used for invoices side by
// side): Type · Code / Description · Basis down the left (frozen), one fixed-
// width column group per factory (or invoice) with Wt/pc · Pcs/pc · Rate ·
// Amt/pc. Collapsible sections with subtotals; green = lowest, red = higher
// (like-for-like columns only); "—" = not available in source, 0.00 = actual
// zero. Click a value to see how it was calculated.

const SUB = ['Wt / pc', 'Pcs / pc', 'Rate', 'Amt / pc'] as const;
const W = 'w-[5.75rem] min-w-[5.75rem]';
const dash = <span className="text-slate-300">—</span>;
const num = (v: number | null | undefined, d: number) => (v == null ? dash : fmtNum(v, d));
const toneClass = (t: Tone) => (t === 'low' ? 'bg-emerald-50 text-emerald-700 font-semibold' : t === 'high' ? 'bg-red-50 text-red-700 font-semibold' : '');

interface Calc {
  title: string;
  lines: string[];
  group: number;
}

export default function CostMatrixTable({
  m,
  columns,
  closed,
  onToggleSection,
  selected,
  onToggleColumn,
  onOpenColumn,
}: {
  m: CostMatrix;
  columns: 'factory' | 'invoice';
  closed: Set<Section>;
  onToggleSection: (s: Section) => void;
  selected?: Set<string>; // column ids ticked for "compare selected"
  onToggleColumn?: (id: string) => void;
  onOpenColumn?: (index: number) => void; // drill into the column's invoices
}) {
  const [calc, setCalc] = useState<Calc | null>(null);
  const g = m.groups;
  const L1 = 'sticky left-0 w-28 min-w-[7rem]';
  const L2 = 'sticky left-[7rem] w-44 min-w-[11rem]';
  const L3 = 'sticky left-[18rem] w-24 min-w-[6rem] border-r border-slate-300';
  const groupBorder = 'border-l border-slate-200';
  const head = 'bg-slate-100 text-xs font-semibold text-slate-600';

  const explain = (row: { type: string; label: string; basis: string | null }, c: CostRow, i: number) => {
    const s = c.sum;
    const lines = [
      `${s.lines} invoice line${s.lines === 1 ? '' : 's'} in ${s.invoices} invoice${s.invoices === 1 ? '' : 's'} · ${fmtNum(s.pieces, 0)} finished pcs`,
    ];
    if (s.weight) lines.push(`Weight: ${fmtNum(s.weight, 4)} ${c.unit ?? (row.basis === 'per g' ? 'g' : '')} ÷ ${fmtNum(s.pieces, 0)} pcs = ${fmtNum(c.weightPerPc, 4)} / pc`);
    if (s.pcs) lines.push(`Pieces: ${fmtNum(s.pcs, 3)} ÷ ${fmtNum(s.pieces, 0)} pcs = ${fmtNum(c.pcsPerPc, 4)} / pc`);
    if (c.section !== 'COMPONENT' && s.qty) lines.push(`Billing qty: ${fmtNum(s.qty, 4)} ÷ ${fmtNum(s.pieces, 0)} pcs = ${fmtNum(c.qtyPerPc, 4)} / pc`);
    if (c.amountPerPc != null) {
      lines.push(`Amount: ${fmtNum(s.amount, 2)} USD ÷ ${fmtNum(s.pieces, 0)} pcs = ${fmtNum(c.amountPerPc, 4)} / pc`);
      if (c.rate != null) lines.push(`Rate: ${fmtNum(s.amount, 2)} ÷ ${fmtNum(s.pricedBase, 4)} ${c.section === 'COMPONENT' ? (c.unit ?? '') : '(billing qty)'} = ${fmtNum(c.rate, 4)} ${row.basis ?? ''}`);
    } else lines.push(c.section === 'COMPONENT' ? 'Not priced: the ERP has no real rate for this component.' : 'No USD exchange rate for the invoice.');
    if (!c.complete && c.amountPerPc != null) lines.push('Partly priced: some lines have no rate, so the amount is understated.');
    if (c.section === 'COMPONENT' && row.type === 'Metal') lines.push('Metal value = grams × purity × the invoice line’s market rate per troy ounce ÷ 31.1035.');
    if (c.chartPerPc != null) lines.push(`Chart labour for this type: ${fmtNum(c.chartPerPc, 2)} / pc`);
    if (c.detail) lines.push(`From: ${c.detail}`);
    setCalc({ title: `${row.type}${row.label !== row.type ? ` · ${row.label}` : ''} — ${g[i].factory}${g[i].invNo ? ` · ${g[i].invNo}` : ''}`, lines, group: i });
  };

  const amountCells = (vals: (number | null)[], cls: (i: number) => string, render: (v: number, i: number) => React.ReactNode = (v) => fmtNum(v, 2)) =>
    vals.map((v, i) => (
      <td key={i} colSpan={4} className={`px-2 text-right tabular-nums ${groupBorder} ${cls(i)}`}>
        {v == null ? dash : render(v, i)}
      </td>
    ));
  const descCell = (text: React.ReactNode, className = '') => (
    <td colSpan={3} className={`sticky left-0 z-10 px-2 border-r border-slate-300 ${className}`}>
      {text}
    </td>
  );

  return (
    <div className="relative">
      <div className="overflow-auto max-h-[72vh]">
        <table className="text-sm border-separate border-spacing-0">
          <thead>
            <tr>
              <th colSpan={3} className={`sticky left-0 top-0 z-40 ${head} h-14 px-2 text-left align-middle border-r border-slate-300`}>
                Description
              </th>
              {g.map((x, i) => (
                <th key={x.id} colSpan={4} className={`sticky top-0 z-20 ${head} h-14 px-2 text-left align-top pt-1.5 ${groupBorder} ${m.bestTotal === i ? 'border-t-2 border-t-emerald-500' : ''}`}>
                  <div className="flex items-center gap-1.5">
                    {onToggleColumn && <input type="checkbox" className="accent-blue-600" checked={selected?.has(x.id) ?? false} onChange={() => onToggleColumn(x.id)} />}
                    <button type="button" onClick={() => onOpenColumn?.(i)} className={`truncate text-slate-800 ${onOpenColumn ? 'hover:text-blue-700 hover:underline' : ''}`}>
                      {columns === 'factory' ? <>{x.company} <span className="text-slate-400">›</span> {x.factory}</> : <>{x.invNo} <span className="text-slate-400">·</span> {fmtDate(x.invDt)}</>}
                    </button>
                    {x.specDiffers.length > 0 && (
                      <span title={`Spec differs — colours switched off: ${x.specDiffers.join('; ')}`} className="text-amber-600 shrink-0">
                        <ExclamationTriangleIcon className="h-4 w-4" />
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-normal text-slate-500 mt-0.5">
                    {x.invoices} invoice{x.invoices === 1 ? '' : 's'} · {fmtNum(x.qty, 0)} pcs
                    {m.incomplete[i] && <span className="text-amber-700"> · cost incomplete</span>}
                  </div>
                </th>
              ))}
            </tr>
            <tr>
              <th className={`${L1} top-14 z-40 ${head} h-8 px-2 text-left`}>Type</th>
              <th className={`${L2} top-14 z-40 ${head} h-8 px-2 text-left`}>Code / Description</th>
              <th className={`${L3} top-14 z-40 ${head} h-8 px-2 text-left`}>Basis</th>
              {g.map((x) => SUB.map((s, k) => <th key={`${x.id}-${s}`} className={`sticky top-14 z-20 ${head} h-8 ${W} px-2 text-right font-medium ${k === 0 ? groupBorder : ''}`}>{s}</th>))}
            </tr>
          </thead>
          <tbody>
            {m.sections.map((s) =>
              s.rows.length === 0 && s.id === 'CHARGE' ? null : (
                <Fragment key={s.id}>
                  <tr>
                    {descCell(
                      <button type="button" onClick={() => onToggleSection(s.id)} className="flex items-center gap-1 font-semibold text-slate-800 pt-3 pb-1">
                        {closed.has(s.id) ? <ChevronRightIcon className="h-3.5 w-3.5" /> : <ChevronDownIcon className="h-3.5 w-3.5" />}
                        {s.title}
                      </button>,
                      'bg-white',
                    )}
                    <td colSpan={g.length * 4} className="bg-white" />
                  </tr>
                  {!closed.has(s.id) &&
                    s.rows.map((row) => (
                      <tr key={row.key} className="h-8 hover:bg-blue-50/40">
                        <td className={`${L1} z-10 bg-white px-2 border-b border-slate-100 text-slate-700`}>
                          <span className="flex items-center gap-1">
                            {row.varies && <span title="Differs by more than 5% between the columns" className="h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0" />}
                            <span className="truncate">{row.type}</span>
                          </span>
                        </td>
                        <td className={`${L2} z-10 bg-white px-2 border-b border-slate-100 text-slate-600 truncate max-w-[11rem]`} title={row.cells.find((c) => c?.detail)?.detail ?? row.label}>
                          {row.type === row.label ? (row.cells.find((c) => c?.detail)?.detail ?? '') : row.label}
                        </td>
                        <td className={`${L3} z-10 bg-white px-2 border-b border-slate-100 text-xs text-slate-500 truncate max-w-[6rem]`}>{row.basis ?? ''}</td>
                        {row.cells.map((c, i) =>
                          !c ? (
                            SUB.map((x, k) => <td key={`${i}-${x}`} className={`${W} px-2 text-right border-b border-slate-100 ${k === 0 ? groupBorder : ''}`}>{dash}</td>)
                          ) : (
                            <Fragment key={i}>
                              <td className={`${W} px-2 text-right tabular-nums border-b border-slate-100 ${groupBorder}`}>
                                {c.weightPerPc != null ? <>{fmtNum(c.weightPerPc, 3)}{c.unit && <span className="text-[10px] text-slate-400 ml-0.5">{c.unit}</span>}</> : dash}
                              </td>
                              <td className={`${W} px-2 text-right tabular-nums border-b border-slate-100`}>{num(c.pcsPerPc ?? c.qtyPerPc, 2)}</td>
                              <td className={`${W} px-2 text-right tabular-nums border-b border-slate-100`}>{num(c.rate, 2)}</td>
                              <td className={`${W} px-2 text-right tabular-nums border-b border-slate-100 ${toneClass(row.tones[i])}`}>
                                <button type="button" onClick={() => explain(row, c, i)} className="hover:underline decoration-dotted">
                                  {num(c.amountPerPc, 2)}
                                  {!c.complete && c.amountPerPc != null && <span className="text-amber-600">*</span>}
                                </button>
                              </td>
                            </Fragment>
                          ),
                        )}
                      </tr>
                    ))}
                  <tr className="h-8 font-semibold">
                    {descCell(s.subtotalLabel, 'bg-slate-50 border-b border-slate-200')}
                    {amountCells(
                      s.subtotal,
                      (i) =>
                        `border-b border-slate-200 ${
                          s.id === 'LABOUR' ? (i === m.bestLabour ? 'bg-emerald-50 text-emerald-700' : i === m.worstLabour ? 'bg-red-50 text-red-700' : 'bg-slate-50') : 'bg-slate-50'
                        }`,
                      (v, i) => (
                        <>
                          {fmtNum(v, 2)}
                          {s.id === 'COMPONENT' && m.incomplete[i] && <span className="text-amber-600" title="Some components have no price in the ERP">*</span>}
                          {s.id === 'LABOUR' && i === m.bestLabour && <span className="font-normal"> · Lowest labour</span>}
                        </>
                      ),
                    )}
                  </tr>
                  {s.id === 'LABOUR' && (
                    <tr className="h-8 font-semibold text-slate-700">
                      {descCell('Chart-calculated labour / pc', 'bg-white border-b border-slate-200')}
                      {amountCells(m.chart, () => 'border-b border-slate-200')}
                    </tr>
                  )}
                </Fragment>
              ),
            )}
            <tr className="h-9 font-bold">
              {descCell(m.exMetal ? 'Total manufacturing cost excl. metal / pc' : 'Total manufacturing cost / pc', 'bg-blue-50 border-y border-slate-300')}
              {amountCells(
                m.total,
                (i) => `border-y border-slate-300 ${i === m.bestTotal ? 'bg-emerald-50 text-emerald-700' : i === m.worstTotal ? 'bg-red-50 text-red-700' : 'bg-blue-50'}`,
                (v, i) => (
                  <>
                    {fmtNum(v, 2)}
                    {m.incomplete[i] && <span className="text-amber-600 font-normal" title="Component cost incomplete — not compared">*</span>}
                    {i === m.bestTotal && <span className="font-normal"> · Lowest total</span>}
                  </>
                ),
              )}
            </tr>
            <tr className="h-8 text-slate-700">
              {descCell('Difference vs lowest total', 'bg-blue-50/50 border-b border-slate-200')}
              {amountCells(m.diffAmount, () => 'bg-blue-50/50 border-b border-slate-200', (v, i) => `${v > 0 ? '+' : ''}${fmtNum(v, 2)} · ${v > 0 ? '+' : ''}${fmtNum(m.diffPct[i] ?? 0, 2)}%`)}
            </tr>
            <tr className="h-8 text-slate-700">
              {descCell('Labour difference vs lowest', 'bg-blue-50/50 border-b border-slate-200')}
              {amountCells(m.labourDiffAmount, () => 'bg-blue-50/50 border-b border-slate-200', (v, i) => `${v > 0 ? '+' : ''}${fmtNum(v, 2)} · ${v > 0 ? '+' : ''}${fmtNum(m.labourDiffPct[i] ?? 0, 2)}%`)}
            </tr>
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 px-3 py-2 border-t border-slate-200 text-xs text-slate-600">
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 border border-emerald-500 bg-emerald-50" /> Lowest (comparable basis)</span>
        <span className="flex items-center gap-1.5"><span className="h-3 w-3 border border-red-500 bg-red-50" /> Higher (comparable basis)</span>
        <span><span className="text-slate-400">—</span> Not available in source · <b>0.00</b> Actual zero</span>
        <span className="flex items-center gap-1"><ExclamationTriangleIcon className="h-3.5 w-3.5 text-amber-600" /> Spec differs: colours switched off for that {columns === 'factory' ? 'factory' : 'invoice'}</span>
        <span><span className="text-amber-600">*</span> Component cost incomplete (ERP has no price for some components) — not compared</span>
        <span className="ml-auto text-slate-500">Click any amount to see its calculation</span>
      </div>

      {calc && (
        <div className="absolute right-3 top-3 z-50 w-[26rem] bg-white border border-slate-300 rounded-lg shadow-xl p-3 text-xs">
          <div className="flex items-start justify-between gap-2">
            <h4 className="font-semibold text-slate-900 text-sm">{calc.title}</h4>
            <button onClick={() => setCalc(null)} className="text-slate-400 hover:text-slate-700"><XMarkIcon className="h-4 w-4" /></button>
          </div>
          <ul className="mt-2 space-y-1 text-slate-700">
            {calc.lines.map((l) => <li key={l} className="tabular-nums">{l}</li>)}
          </ul>
          {onOpenColumn && (
            <button onClick={() => { onOpenColumn(calc.group); setCalc(null); }} className="mt-2 text-blue-700 hover:underline">
              Open the source invoices →
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export type { CostGroup };
