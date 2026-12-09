export const SUMMARY_CARD_COLUMN_GAP_PX = 16;

export type TrackStubDescriptors = {
  clientWidth: PropertyDescriptor | undefined;
  computedStyle: PropertyDescriptor | undefined;
};

export function stubTrackGap(): TrackStubDescriptors {
  const clientWidth = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "clientWidth"
  );
  const computedStyle = Object.getOwnPropertyDescriptor(
    globalThis.window,
    "getComputedStyle"
  );
  const original = globalThis.window.getComputedStyle.bind(globalThis.window);
  Object.defineProperty(globalThis.window, "getComputedStyle", {
    configurable: true,
    value: (element: Element, pseudo?: string | null) => {
      const style = original(element, pseudo ?? undefined);
      return new Proxy(style, {
        get(target, key) {
          if (key === "columnGap") {
            return `${SUMMARY_CARD_COLUMN_GAP_PX}px`;
          }
          const value = Reflect.get(target, key, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    },
    writable: true,
  });
  return { clientWidth, computedStyle };
}

export function stubTrackWidth(width: number): void {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => width,
  });
}

export function restoreTrackStub(descriptors: TrackStubDescriptors): void {
  restoreOwnProperty(
    HTMLElement.prototype,
    "clientWidth",
    descriptors.clientWidth
  );
  restoreOwnProperty(
    globalThis.window,
    "getComputedStyle",
    descriptors.computedStyle
  );
}

function restoreOwnProperty(
  target: object,
  key: string,
  descriptor: PropertyDescriptor | undefined
): void {
  if (descriptor) {
    Object.defineProperty(target, key, descriptor);
    return;
  }
  Reflect.deleteProperty(target, key);
}
