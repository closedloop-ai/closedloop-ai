import { vi } from "vitest";

export type ElectronModuleMock = {
  deregister: () => void;
};

export function registerElectronModuleMock(): ElectronModuleMock {
  vi.doMock("electron", async () => {
    const stub = await import("./electron-main-module-stub.js");
    return { ...stub, default: stub.default };
  });
  return {
    deregister: () => {
      vi.doUnmock("electron");
    },
  };
}

export function registerElectronPreloadMock(): ElectronModuleMock {
  vi.doMock("electron", async () => {
    const stub = await import("./electron-module-stub.js");
    return { ...stub, default: stub.default };
  });
  vi.doMock("node:module", async (importOriginal) => {
    const actual = await importOriginal<typeof import("node:module")>();
    const stub = await import("./electron-module-stub.js");
    return {
      ...actual,
      createRequire: (from: string | URL) => {
        const required = actual.createRequire(from);
        return new Proxy(required, {
          apply: (_target, _thisArg, args: unknown[]) =>
            args[0] === "electron"
              ? stub
              : Reflect.apply(required, undefined, args as [string]),
        });
      },
    };
  });
  return {
    deregister: () => {
      vi.doUnmock("electron");
      vi.doUnmock("node:module");
    },
  };
}
