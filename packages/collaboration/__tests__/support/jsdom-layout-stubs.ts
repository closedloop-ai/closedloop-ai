import { afterAll, beforeAll } from "vitest";

export function installJsdomLayoutStubs(): void {
  let installed: {
    target: object;
    key: string;
    original: PropertyDescriptor | undefined;
  }[] = [];

  beforeAll(() => {
    const stubs = [
      { target: Range.prototype, key: "getClientRects", value: () => [] },
      {
        target: Range.prototype,
        key: "getBoundingClientRect",
        value: () => new DOMRect(),
      },
      {
        target: Element.prototype,
        key: "scrollIntoView",
        value: () => undefined,
      },
    ];
    installed = stubs.map(({ target, key, value }) => {
      const original = Object.getOwnPropertyDescriptor(target, key);
      Object.defineProperty(target, key, { configurable: true, value });
      return { target, key, original };
    });
  });

  afterAll(() => {
    for (const { target, key, original } of installed) {
      if (original) {
        Object.defineProperty(target, key, original);
      } else {
        Reflect.deleteProperty(target, key);
      }
    }
    installed = [];
  });
}
