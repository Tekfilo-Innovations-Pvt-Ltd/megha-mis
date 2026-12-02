// Invoice amounts → USD for the SKU Wise Labour Comparison, at the invoice's
// own exchange rate (tbl_factory_invoice_main.exchange_rate) — the rate when the
// invoice was made, not today's (approved 2026-12-02). The original currency
// values stay visible in the line drill-down.
//
// The ERP stores the rate as units of the invoice currency per 1 USD (USD
// invoices carry 1), so USD = amount ÷ rate. Returns the factor to multiply
// by, or null when the invoice has no usable rate (the line is then shown
// without amounts rather than guessed).
export const REPORT_CURRENCY = 'USD';

export function toUsd(currency: string | null | undefined, exchangeRate: number | null | undefined): number | null {
  if ((currency ?? '').trim().toUpperCase() === REPORT_CURRENCY) return 1;
  if (!exchangeRate || !Number.isFinite(exchangeRate) || exchangeRate <= 0) return null;
  return 1 / exchangeRate;
}
