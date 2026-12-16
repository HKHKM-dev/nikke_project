import { describe, expect, it } from 'vitest';
import { HUD_FALLBACK_OPTION, HUD_GRAY_OPTION, HUD_JUMPS_CACHE_KEY, hudReading } from '../hud-jumps.ts';

describe('hudReading', () => {
  it('既定は閾値 150 だけで読み、いままでのキャッシュを使う', () => {
    expect(hudReading({})).toEqual({ args: [], cacheKey: HUD_JUMPS_CACHE_KEY });
    expect(hudReading({ [HUD_FALLBACK_OPTION]: '0', [HUD_GRAY_OPTION]: '0' })).toEqual({
      args: [],
      cacheKey: HUD_JUMPS_CACHE_KEY,
    });
  });

  it('--opt hud-fallback=1 で hud.ts --fallback で読み、別の名前のキャッシュに置く', () => {
    expect(hudReading({ [HUD_FALLBACK_OPTION]: '1' })).toEqual({
      args: ['--fallback'],
      cacheKey: `${HUD_JUMPS_CACHE_KEY}-fallback`,
    });
  });

  it('--opt hud-gray=1 で hud.ts --gray で読み、別の名前のキャッシュに置く。両方なら両方の名前', () => {
    expect(hudReading({ [HUD_GRAY_OPTION]: '1' })).toEqual({
      args: ['--gray'],
      cacheKey: `${HUD_JUMPS_CACHE_KEY}-gray`,
    });
    expect(hudReading({ [HUD_FALLBACK_OPTION]: '1', [HUD_GRAY_OPTION]: '1' })).toEqual({
      args: ['--fallback', '--gray'],
      cacheKey: `${HUD_JUMPS_CACHE_KEY}-fallback-gray`,
    });
  });
});
