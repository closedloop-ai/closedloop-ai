import { describe, expect, it } from "vitest";
import { installsLoaderHook } from "../scripts/node-test-census.mjs";

describe("installsLoaderHook without named bindings", () => {
  it("does not fire on a default import of node:module", () => {
    expect(
      installsLoaderHook(
        'import nodeModule from "node:module";\nnodeModule.registerHooks({});\n',
        "d.ts"
      )
    ).toBe(false);
  });

  it("does not fire on a namespace import of node:module", () => {
    expect(
      installsLoaderHook(
        'import * as mod from "node:module";\nmod.registerHooks({});\n',
        "n.ts"
      )
    ).toBe(false);
  });
});
