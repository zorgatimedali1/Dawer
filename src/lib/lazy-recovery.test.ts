import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isChunkLoadError, withChunkRecovery } from '@/lib/lazy-recovery';

const RELOADED_FLAG = 'dawer:chunk-recovery-reloaded';

describe('isChunkLoadError', () => {
  it('detects the common stale-chunk messages', () => {
    expect(
      isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /assets/a.js')),
    ).toBe(true);
    expect(isChunkLoadError(new Error('Loading chunk 42 failed'))).toBe(true);
    expect(isChunkLoadError(new Error('boom'))).toBe(false);
  });
});

describe('withChunkRecovery', () => {
  const originalLocation = window.location;
  let reload: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    window.sessionStorage.clear();
    reload = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, reload },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('returns the loaded module and clears the reload guard on success', async () => {
    window.sessionStorage.setItem(RELOADED_FLAG, '1');
    const loader = vi.fn(async () => ({ default: 'component' }));

    await expect(withChunkRecovery(loader)()).resolves.toEqual({ default: 'component' });
    expect(window.sessionStorage.getItem(RELOADED_FLAG)).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads once on a chunk error and suspends while the page reloads', async () => {
    const loader = vi.fn(async () => {
      throw new TypeError('Failed to fetch dynamically imported module: /assets/old.js');
    });
    const pending = withChunkRecovery(loader)();
    let settled = false;
    void pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );

    await Promise.resolve();
    await Promise.resolve();

    expect(reload).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem(RELOADED_FLAG)).toBe('1');
    expect(settled).toBe(false);
  });

  it('rethrows on a second chunk failure instead of reloading in a loop', async () => {
    window.sessionStorage.setItem(RELOADED_FLAG, '1');
    const loader = vi.fn(async () => {
      throw new TypeError('Failed to fetch dynamically imported module: /assets/old.js');
    });

    await expect(withChunkRecovery(loader)()).rejects.toThrow(
      'Failed to fetch dynamically imported module',
    );
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload for non-chunk errors', async () => {
    const loader = vi.fn(async () => {
      throw new Error('boom');
    });

    await expect(withChunkRecovery(loader)()).rejects.toThrow('boom');
    expect(reload).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(RELOADED_FLAG)).toBeNull();
  });
});
