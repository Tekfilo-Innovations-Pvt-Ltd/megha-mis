import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSwrCache } from '@/lib/swrCache';

describe('createSwrCache', () => {
  beforeEach(() => vi.useFakeTimers({ now: 0 }));
  afterEach(() => vi.useRealTimers());

  it('serves fresh data without reloading, and shares a load in flight', async () => {
    const cache = createSwrCache<number>({ freshMs: 1000, staleMs: 10_000, max: 5 });
    const loader = vi.fn(async () => 1);
    const [a, b] = await Promise.all([cache.get('k', loader), cache.get('k', loader)]);
    expect(a.value).toBe(1);
    expect(b.value).toBe(1);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('serves stale data at once and reloads it in the background', async () => {
    const cache = createSwrCache<number>({ freshMs: 1000, staleMs: 10_000, max: 5 });
    let n = 0;
    const loader = vi.fn(async () => ++n);
    expect((await cache.get('k', loader)).value).toBe(1);
    vi.setSystemTime(2000); // stale
    expect((await cache.get('k', loader)).value).toBe(1); // the old value, at once
    await Promise.resolve();
    await Promise.resolve();
    expect((await cache.get('k', loader)).value).toBe(2); // the reload replaced it
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('reloads after staleMs, on force, and does not keep failures', async () => {
    const cache = createSwrCache<number>({ freshMs: 1000, staleMs: 10_000, max: 5 });
    let n = 0;
    const loader = async () => ++n;
    await cache.get('k', loader);
    vi.setSystemTime(20_000);
    expect((await cache.get('k', loader)).value).toBe(2);
    expect((await cache.get('k', loader, true)).value).toBe(3);
    const failing = vi.fn(async () => {
      throw new Error('ERP down');
    });
    await expect(cache.get('x', failing)).rejects.toThrow('ERP down');
    await expect(cache.get('x', failing)).rejects.toThrow('ERP down');
    expect(failing).toHaveBeenCalledTimes(2);
  });
});
