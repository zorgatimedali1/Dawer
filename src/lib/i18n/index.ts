import * as frDict from './fr';

export type Locale = 'fr' | 'en';

/** Widened view of the FR dictionary: every value is a plain string. */
export type Dictionary = {
  readonly [Namespace in keyof typeof frDict]: {
    readonly [Key in keyof (typeof frDict)[Namespace]]: string;
  };
};

const fr = frDict as unknown as Dictionary;

// French ships in the main bundle (it is the default UI locale). The English
// dictionary is a second-sized copy of ~700 strings, so it is fetched on
// demand only when the merchant switches to EN - French users never pay for it.
export const translations: Record<Locale, Dictionary> = {
  fr,
  en: fr,
};

const listeners = new Set<() => void>();
let enLoaded = false;
let enRequest: Promise<void> | null = null;

export function ensureDictionary(locale: Locale): Promise<void> {
  if (locale !== 'en' || enLoaded) return Promise.resolve();
  if (!enRequest) {
    enRequest = import('./en')
      .then((module) => {
        translations.en = module as unknown as Dictionary;
        enLoaded = true;
        for (const listener of listeners) listener();
      })
      .catch(() => {
        // Keep the French fallback and allow a later retry.
        enRequest = null;
      });
  }
  return enRequest;
}

export function subscribeDictionary(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getDictionary(locale: Locale): Dictionary {
  return translations[locale];
}

/** Replaces `{name}` placeholders inside a translated string. */
export function interpolate(
  template: string,
  values: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : match,
  );
}

/**
 * Best-effort translation for dynamic service/API error strings: known
 * messages are replaced with the locale variant, unknown ones pass through.
 */
export function msg(dict: Dictionary, text: string): string {
  const table = dict.errors as Readonly<Record<string, string | undefined>>;
  return table[text] ?? text;
}
