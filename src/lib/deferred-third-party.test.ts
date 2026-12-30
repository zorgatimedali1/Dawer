import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('deferred third-party loading', () => {
  beforeEach(() => {
    vi.resetModules();
    document.head.innerHTML = '';
    window.history.replaceState({}, '', '/');
    vi.stubGlobal('requestIdleCallback', (callback: () => void) => {
      callback();
      return 1;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('injects the Google Fonts stylesheet once', async () => {
    const { loadWebFont } = await import('./deferred-third-party');
    loadWebFont();
    loadWebFont();

    const links = document.head.querySelectorAll('link[data-dawer-web-font]');
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute('href')).toContain('fonts.googleapis.com');
    expect(links[0]?.getAttribute('rel')).toBe('stylesheet');
  });

  it('starts gtag only when the page is idle', async () => {
    const { initAnalyticsWhenIdle } = await import('./deferred-third-party');
    initAnalyticsWhenIdle();
    window.dispatchEvent(new Event('load'));

    const script = document.head.querySelector('script[src*="googletagmanager.com/gtag/js"]');
    expect(script).not.toBeNull();
    const analytics = window as Window & { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void };
    expect(analytics.gtag).toBeTypeOf('function');
    expect(analytics.dataLayer?.length).toBeGreaterThanOrEqual(2);
  });
});
