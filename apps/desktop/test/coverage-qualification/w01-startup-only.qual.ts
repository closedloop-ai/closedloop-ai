import { expect, test } from "@playwright/test";
import { documentStates, type FixtureResult, runFixture } from "./launch";
import { allFailures, functionCount, witnessedFunctions } from "./oracle";
import { row } from "./rows";

function startupOnlyCount(result: FixtureResult): number {
  const path = "apps/desktop/dist/renderer/early.js";
  const source = result.sources.get(path) ?? "";
  const fn = witnessedFunctions(source).find((f) => f.name === "startupOnly");
  const entry = result.record.windows.find(
    (w) => w.window === result.roles.get("main")
  );
  const script = entry?.scripts.find((s) => s.path === path);
  return fn && script ? functionCount(script, fn.offset, source.length) : -1;
}

for (const [id, variant] of [
  ["W1:plain", "plain"],
  ["W1:initial-route", "initial-route"],
] as const) {
  test(`W1 startup-only code, ${variant} launch`, row(id), async () => {
    const result = await runFixture({
      scenario: "basic",
      preloads: variant === "initial-route" ? ["initial-route.cjs"] : [],
    });
    expect(allFailures(result.verdict)).toEqual([]);
    expect(documentStates(result)).toEqual(["main:0 written"]);
    expect(startupOnlyCount(result)).toBe(1);
    if (variant === "initial-route") {
      expect(result.record.windows[0]?.urlAtStart).toBe(
        "app://renderer/index.html#/initial-route"
      );
    }
  });
}
