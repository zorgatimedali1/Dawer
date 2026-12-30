import { useEffect, useSyncExternalStore } from 'react';
import { useOptionalAppContext } from '@/contexts/app-context';
import {
  ensureDictionary,
  subscribeDictionary,
  translations,
  type Dictionary,
  type Locale,
} from '@/lib/i18n';

/**
 * Translation lookup bound to the active locale. Falls back to French when no
 * provider is mounted (tests, isolated renders) so copy never falls back to a
 * raw key. English is loaded lazily on demand; until its chunk resolves the
 * French dictionary is painted and the subscription swaps it in.
 */
export function useT(): Dictionary {
  const locale = useLocale();
  useEffect(() => {
    void ensureDictionary(locale);
  }, [locale]);
  return useSyncExternalStore(
    subscribeDictionary,
    () => translations[locale],
    () => translations[locale],
  );
}

/** Active locale, French when no provider is mounted. */
export function useLocale(): Locale {
  return useOptionalAppContext()?.locale ?? 'fr';
}

export default useT;
