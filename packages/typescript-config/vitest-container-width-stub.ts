const STUB_CONTAINER_HEIGHT_PX = 600;

export const DEFAULT_STUB_CONTAINER_WIDTH_PX = 800;

type ObserverRegistration = {
  callback: ResizeObserverCallback;
  targets: Set<Element>;
  observer: ResizeObserver;
};

export type ResizableContainerWidthStub = {
  setWidth: (widthPx: number) => void;
  restore: () => void;
};

export function createContainerWidthObserverShim(
  readWidthPx: () => number,
  registry?: Set<ObserverRegistration>
): typeof ResizeObserver {
  return class ContainerWidthResizeObserver implements ResizeObserver {
    private readonly registration: ObserverRegistration;

    constructor(callback: ResizeObserverCallback) {
      this.registration = {
        callback,
        observer: this,
        targets: new Set<Element>(),
      };
      registry?.add(this.registration);
    }

    observe(target: Element, _options?: ResizeObserverOptions): void {
      this.registration.targets.add(target);
      notifyTargets(this.registration, [target], readWidthPx());
    }

    unobserve(target: Element): void {
      this.registration.targets.delete(target);
    }

    disconnect(): void {
      this.registration.targets.clear();
      registry?.delete(this.registration);
    }
  };
}

export function stubContainerWidthPx(widthPx: number): () => void {
  return installContainerWidthStub(widthPx).restore;
}

export function stubResizableContainerWidthPx(
  initialWidthPx: number
): ResizableContainerWidthStub {
  return installContainerWidthStub(initialWidthPx);
}

function notifyRegistration(
  registration: ObserverRegistration,
  widthPx: number
): void {
  notifyTargets(registration, registration.targets, widthPx);
}

function notifyTargets(
  registration: ObserverRegistration,
  targets: Iterable<Element>,
  widthPx: number
): void {
  for (const target of targets) {
    const size: ResizeObserverSize = {
      inlineSize: widthPx,
      blockSize: STUB_CONTAINER_HEIGHT_PX,
    };
    const entry: ResizeObserverEntry = {
      target,
      contentRect: new DOMRect(0, 0, widthPx, STUB_CONTAINER_HEIGHT_PX),
      borderBoxSize: [size],
      contentBoxSize: [size],
      devicePixelContentBoxSize: [size],
    };
    registration.callback([entry], registration.observer);
  }
}

function installContainerWidthStub(
  initialWidthPx: number
): ResizableContainerWidthStub {
  const previous = Object.getOwnPropertyDescriptor(
    globalThis,
    "ResizeObserver"
  );
  let currentWidthPx = initialWidthPx;
  const live = new Set<ObserverRegistration>();

  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    writable: true,
    value: createContainerWidthObserverShim(() => currentWidthPx, live),
  });

  return {
    setWidth: (widthPx: number) => {
      currentWidthPx = widthPx;
      for (const registration of live) {
        notifyRegistration(registration, currentWidthPx);
      }
    },
    restore: () => {
      live.clear();
      if (previous) {
        Object.defineProperty(globalThis, "ResizeObserver", previous);
        return;
      }
      Reflect.deleteProperty(globalThis, "ResizeObserver");
    },
  };
}
