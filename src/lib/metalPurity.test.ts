import { describe, expect, it } from 'vitest';
import { purityOf, purityOfLot } from '@/lib/metalPurity';

describe('purityOfLot', () => {
  it('reads gold karat, silver and platinum from lot codes', () => {
    expect(purityOfLot('14KW-0012')).toBe('14K');
    expect(purityOfLot('18K YG')).toBe('18K');
    expect(purityOfLot('10KTT')).toBe('10K');
    expect(purityOfLot('S925-001')).toBe('925');
    expect(purityOfLot('PT950')).toBe('PT950');
    expect(purityOfLot('GOLD SOLDER')).toBeNull();
  });
  it('joins several purities on a line', () => {
    expect(purityOf(['14KW', '18KY', '14KY'])).toBe('14K/18K');
    expect(purityOf([null, ''])).toBeNull();
  });
});
