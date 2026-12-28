/** Removes keys from an error map while keeping honest optional properties. */
export function clearFieldErrors<K extends string>(
  prev: Partial<Record<K, string>>,
  ...keys: K[]
): Partial<Record<K, string>> {
  let changed = false;
  const next: Partial<Record<K, string>> = { ...prev };
  for (const key of keys) {
    if (key in next) {
      delete next[key];
      changed = true;
    }
  }
  return changed ? next : prev;
}
