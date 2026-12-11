export function stubGridTier(matches: boolean): PropertyDescriptor | undefined {
  const previous = Object.getOwnPropertyDescriptor(
    globalThis.window,
    "matchMedia"
  );
  Object.defineProperty(globalThis.window, "matchMedia", {
    configurable: true,
    value: (query: string): MediaQueryList => ({
      matches,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
    writable: true,
  });
  return previous;
}

export function restoreGridTier(
  previous: PropertyDescriptor | undefined
): void {
  if (previous) {
    Object.defineProperty(globalThis.window, "matchMedia", previous);
    return;
  }
  Reflect.deleteProperty(globalThis.window, "matchMedia");
}
