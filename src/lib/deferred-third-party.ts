const WEB_FONT_HREF =
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap';
const GA_MEASUREMENT_ID = 'G-XZX2D0VCQ4';

type IdleWindow = Window & {
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
};

type GtagWindow = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
};

function whenIdle(task: () => void, timeout = 2500): void {
  if (typeof window === 'undefined') return;
  const idleWindow = window as IdleWindow;
  if (typeof idleWindow.requestIdleCallback === 'function') {
    idleWindow.requestIdleCallback(task, { timeout });
    return;
  }
  window.setTimeout(task, Math.min(timeout, 1200));
}

/**
 * Google Fonts is a third-party stylesheet: injecting it from JS keeps it off
 * the render-blocking path. The system font stack in Tailwind is a complete
 * fallback, so the first paint never waits on fonts.googleapis.com.
 */
export function loadWebFont(): void {
  if (typeof document === 'undefined') return;
  if (document.querySelector('link[data-dawer-web-font]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = WEB_FONT_HREF;
  link.dataset.dawerWebFont = 'true';
  document.head.appendChild(link);
}

/**
 * GTM/gtag used to sit as parser-blocking inline scripts in index.html. It is
 * analytics only, so load it once the page is idle (or sooner on interaction)
 * without delaying the app bundle or first paint.
 */
export function initAnalyticsWhenIdle(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  let started = false;
  const start = () => {
    if (started) return;
    started = true;

    const analyticsWindow = window as GtagWindow;
    const dataLayer = (analyticsWindow.dataLayer = analyticsWindow.dataLayer ?? []);
    analyticsWindow.gtag = (...args: unknown[]) => {
      dataLayer.push(args);
    };
    analyticsWindow.gtag('js', new Date());
    analyticsWindow.gtag('config', GA_MEASUREMENT_ID);

    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`;
    document.head.appendChild(script);
  };

  const schedule = () => whenIdle(start);
  if (document.readyState === 'complete') {
    schedule();
  } else {
    window.addEventListener('load', schedule, { once: true });
  }

  const onInteraction = () => {
    window.removeEventListener('pointerdown', onInteraction);
    window.removeEventListener('keydown', onInteraction);
    start();
  };
  window.addEventListener('pointerdown', onInteraction, { once: true, passive: true });
  window.addEventListener('keydown', onInteraction, { once: true });
}
