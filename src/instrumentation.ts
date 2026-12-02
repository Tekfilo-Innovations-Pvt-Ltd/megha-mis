// Next.js server start hook: warm the default report data (src/lib/warmup.ts).
// Next also builds this file for the edge runtime (no file system or database
// there), so the import must sit inside this exact NEXT_RUNTIME check — that is
// what lets the edge build leave the Node-only code out.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { startWarmup } = await import('./lib/warmup');
    startWarmup();
  }
}
