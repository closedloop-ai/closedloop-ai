class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

export function installPaletteJsdomShims(): () => void {
  const originalResizeObserver = Object.getOwnPropertyDescriptor(
    globalThis,
    "ResizeObserver"
  );
  const originalScrollIntoView = Object.getOwnPropertyDescriptor(
    Element.prototype,
    "scrollIntoView"
  );
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    value: ResizeObserverStub,
    writable: true,
  });
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    value: () => undefined,
    writable: true,
  });

  return () => {
    restoreDescriptor(globalThis, "ResizeObserver", originalResizeObserver);
    restoreDescriptor(
      Element.prototype,
      "scrollIntoView",
      originalScrollIntoView
    );
  };
}

function restoreDescriptor(
  target: object,
  key: string,
  descriptor: PropertyDescriptor | undefined
) {
  if (descriptor === undefined) {
    Reflect.deleteProperty(target, key);
    return;
  }
  Object.defineProperty(target, key, descriptor);
}
