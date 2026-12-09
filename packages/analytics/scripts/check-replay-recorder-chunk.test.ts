// @vitest-environment node
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { inspectRecorderChunk } from "./check-replay-recorder-chunk.mjs";

const resolveShipped = createRequire(import.meta.url).resolve;
const RECORDER = "static/chunks/recorder.js";
const EAGER = [
  "static/chunks/core.js",
  "static/chunks/tracing.js",
  "static/chunks/dead-clicks.js",
];
const ROOT_MAIN = "static/chunks/main.js";

const created: string[] = [];

afterEach(() => {
  for (const dir of created.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function nextDir(options: {
  rootMainFiles?: string[];
  entryJSFiles?: Record<string, string[]>;
  recorder?: boolean;
}): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "recorder-chunk-"));
  created.push(dir);
  mkdirSync(path.join(dir, "static", "chunks"), { recursive: true });
  mkdirSync(path.join(dir, "server", "app", "(site)"), { recursive: true });
  const shipped: [string, string][] = [
    ["posthog-js-shipped/dist/module.js", EAGER[0]],
    ["posthog-js-shipped/dist/tracing-headers.js", EAGER[1]],
    ["posthog-js-shipped/dist/dead-clicks-autocapture.js", EAGER[2]],
  ];
  if (options.recorder !== false) {
    shipped.push(["posthog-js-shipped/dist/posthog-recorder.js", RECORDER]);
  }
  for (const [specifier, chunk] of shipped) {
    copyFileSync(resolveShipped(specifier), path.join(dir, chunk));
  }
  writeFileSync(path.join(dir, ROOT_MAIN), "self.main=1");
  writeFileSync(
    path.join(dir, "build-manifest.json"),
    JSON.stringify({ rootMainFiles: options.rootMainFiles ?? [ROOT_MAIN] })
  );
  const entryJSFiles = options.entryJSFiles ?? {
    "[project]/apps/web/app/layout": EAGER,
  };
  writeFileSync(
    path.join(
      dir,
      "server",
      "app",
      "(site)",
      "page_client-reference-manifest.js"
    ),
    `globalThis.__RSC_MANIFEST = globalThis.__RSC_MANIFEST || {};
globalThis.__RSC_MANIFEST["/(site)/page"] = ${JSON.stringify({ entryJSFiles })};`
  );
  return dir;
}

describe("session-replay recorder chunk check (ISS-13487)", () => {
  it("passes when the recorder is only an on-demand chunk", () => {
    expect(inspectRecorderChunk(nextDir({}))).toEqual([]);
  });

  it("fails when a route's entry JS carries the recorder", () => {
    const dir = nextDir({
      entryJSFiles: {
        "[project]/apps/web/app/layout": EAGER,
        "[project]/apps/web/app/(site)/page": [...EAGER, RECORDER],
      },
    });
    expect(inspectRecorderChunk(dir)).toEqual([
      `${RECORDER} carries the recorder and is first-load JS`,
    ]);
  });

  it("fails when the root main files carry the recorder", () => {
    const dir = nextDir({ rootMainFiles: [ROOT_MAIN, RECORDER] });
    expect(inspectRecorderChunk(dir)).toEqual([
      `${RECORDER} carries the recorder and is first-load JS`,
    ]);
  });

  it("fails rather than passing when it cannot find the recorder or any entry JS", () => {
    expect(inspectRecorderChunk(nextDir({ recorder: false }))).toHaveLength(1);
    expect(inspectRecorderChunk(nextDir({ entryJSFiles: {} }))).toEqual([
      "no route manifest lists entry JS files",
    ]);
  });
});
