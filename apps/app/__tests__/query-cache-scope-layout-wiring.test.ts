import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { renderedPositionOf } from "./support/renders-imported-component";

const LAYOUT_PATH = path.join(process.cwd(), "app", "layout.tsx");
const BINDING_MODULE = "@/lib/query-cache-scope-binding";
const BINDING_EXPORT = "QueryCacheScopeBinding";
const ADAPTERS_MODULE = "@/lib/app-core-adapters";
const ADAPTERS_EXPORT = "AppCoreAdapterProvider";

const layoutSource = readFileSync(LAYOUT_PATH, "utf8");

describe("root layout query cache identity wiring", () => {
  it("renders the cache identity binding", () => {
    expect(
      renderedPositionOf(layoutSource, BINDING_MODULE, BINDING_EXPORT)
    ).toBeDefined();
  });

  it("renders it before the app-core adapters that every query sits under", () => {
    const binding = renderedPositionOf(
      layoutSource,
      BINDING_MODULE,
      BINDING_EXPORT
    );
    const adapters = renderedPositionOf(
      layoutSource,
      ADAPTERS_MODULE,
      ADAPTERS_EXPORT
    );

    expect(binding).toBeDefined();
    expect(adapters).toBeDefined();
    expect(binding as number).toBeLessThan(adapters as number);
  });
});
