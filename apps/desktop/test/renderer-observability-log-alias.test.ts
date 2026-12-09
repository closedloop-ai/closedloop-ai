import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveConfig } from "vite";
import { describe, test } from "vitest";
import { log } from "../src/renderer/shared/observability-log-stub";

const desktopDir = path.dirname(
  fileURLToPath(new URL("../package.json", import.meta.url))
);
const STUB_PATH = path.join(
  desktopDir,
  "src/renderer/shared/observability-log-stub.ts"
);

type AliasEntry = { find: string | RegExp; replacement: string };

function aliasFor(
  entries: readonly AliasEntry[],
  specifier: string
): string | undefined {
  return entries.find((entry) =>
    typeof entry.find === "string"
      ? specifier === entry.find || specifier.startsWith(`${entry.find}/`)
      : entry.find.test(specifier)
  )?.replacement;
}

describe("renderer redirect of @repo/observability/log", () => {
  test("sends the logger import to the process-free stub and nothing else under observability", async () => {
    const config = await resolveConfig(
      { configFile: path.join(desktopDir, "vite.renderer.config.ts") },
      "build",
      "production",
      "production"
    );
    const entries = config.resolve.alias as readonly AliasEntry[];

    assert.equal(aliasFor(entries, "@repo/observability/log"), STUB_PATH);
    assert.notEqual(
      aliasFor(entries, "@repo/observability/telemetry/origin"),
      STUB_PATH
    );
  });

  test("the stub drops every call and flushes immediately", async () => {
    assert.equal(log.error("boom", { code: 1 }), undefined);
    assert.equal(log.warn("careful"), undefined);
    assert.equal(await log.flush(), undefined);
  });
});
