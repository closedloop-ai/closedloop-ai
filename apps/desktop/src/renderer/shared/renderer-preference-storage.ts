const TRUE_VALUE = "true";
const FALSE_VALUE = "false";

export function readRendererBooleanPreference(
  key: string,
  fallback: boolean
): boolean {
  if (globalThis.window === undefined) {
    return fallback;
  }
  try {
    const stored = globalThis.window.localStorage.getItem(key);
    if (stored === TRUE_VALUE) {
      return true;
    }
    if (stored === FALSE_VALUE) {
      return false;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function writeRendererBooleanPreference(
  key: string,
  value: boolean
): void {
  if (globalThis.window === undefined) {
    return;
  }
  try {
    globalThis.window.localStorage.setItem(
      key,
      value ? TRUE_VALUE : FALSE_VALUE
    );
  } catch {}
}
