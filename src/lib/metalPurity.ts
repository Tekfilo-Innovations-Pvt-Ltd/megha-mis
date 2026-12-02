// Metal purity from metal lot codes, as the ERP writes them: "14KW", "18K YG",
// "10KTT" → 14K / 18K / 10K; silver "925" / "S925" → 925; platinum "PT950" /
// "PT 900" → PT950 / PT900. Several purities on one line are joined ("14K/18K").
// Pure: server and browser.

const GOLD = /(?:^|[^0-9])(9|10|14|18|22|24)\s*K(?![A-Z]{3})/;
const PLATINUM = /PT\s*(\d{3})/;
const SILVER = /(?:^|[^0-9])(925|999)(?![0-9])/;

export function purityOfLot(lotCode: string | null | undefined): string | null {
  const code = (lotCode ?? '').toUpperCase();
  const pt = PLATINUM.exec(code);
  if (pt) return `PT${pt[1]}`;
  const gold = GOLD.exec(code);
  if (gold) return `${gold[1]}K`;
  const silver = SILVER.exec(code);
  if (silver) return silver[1];
  return null;
}

export function purityOf(lotCodes: (string | null | undefined)[]): string | null {
  const all = Array.from(new Set(lotCodes.map(purityOfLot).filter((p): p is string => p != null))).sort();
  return all.length ? all.join('/') : null;
}
