import assert from "node:assert/strict";
import { beforeAll, test, vi } from "vitest";

vi.mock("electron", async () => {
  const stub = await import("./helpers/electron-module-stub.js");
  return { ...stub, default: stub.default };
});

vi.mock("node:module", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:module")>();
  const stub = await import("./helpers/electron-module-stub.js");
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

const CHANNEL = "desktop:db:get-insights";

type ExposedDesktopApi = {
  db: {
    getInsights: (
      section: string,
      period: string,
      scope?: string
    ) => Promise<unknown>;
  };
};

let invokeArgs: unknown[][];

beforeAll(async () => {
  const stub = await import("./helpers/electron-module-stub.js");
  stub.resetElectronModuleStub();
  await import("../src/main/preload-design-system.js");
  const api = stub.exposedMainWorldApi("desktopApi") as ExposedDesktopApi;
  await api.db.getInsights("utilization", "7", "me");
  invokeArgs = stub.rendererInvokeArgsFor(CHANNEL);
}, 300_000);

test("ISS-10541: the bridge under test was actually reached", () => {
  assert.equal(invokeArgs.length, 1);
});

test("ISS-10541: the preload forwards section, period and scope in their own slots", () => {
  assert.deepEqual(invokeArgs[0], ["utilization", "7", "me"]);
});

test("ISS-10541: no fourth argument is sent, so no handler can read one", () => {
  assert.equal(invokeArgs[0]?.length, 3);
});

test("ISS-10541: an omitted scope stays omitted rather than shifting", async () => {
  const stub = await import("./helpers/electron-module-stub.js");
  const api = stub.exposedMainWorldApi("desktopApi") as ExposedDesktopApi;
  await api.db.getInsights("agents", "30");
  const calls = stub.rendererInvokeArgsFor(CHANNEL);
  assert.deepEqual(calls.at(-1), ["agents", "30", undefined]);
});
