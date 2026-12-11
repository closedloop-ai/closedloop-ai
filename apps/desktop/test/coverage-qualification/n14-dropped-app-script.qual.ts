import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import { documentStates, runFixture, writeConsumerFixture } from "./launch";
import { allFailures } from "./oracle";
import { CONSUMER_FIXTURES_ENV } from "./qualification-env";
import { row } from "./rows";

test(
  "N14 an app script the reducer cannot keep",
  row("N14:dropped-chunk"),
  async () => {
    const result = await runFixture({ scenario: "droppedChunk" });
    expect(allFailures(result.verdict)).toEqual([]);
    expect(documentStates(result)).toEqual(["main:0 written"]);
    expect(result.record.dropped.appScripts).toBeGreaterThanOrEqual(1);
    writeConsumerFixture("n14-dropped-chunk", result, {
      expect: "app_scripts_dropped",
    });
    const dir = process.env[CONSUMER_FIXTURES_ENV];
    if (dir) {
      for (const [name, value] of [
        ["absent", undefined],
        ["string", "1"],
        ["negative", -1],
      ] as const) {
        const dropped: Record<string, unknown> = { ...result.record.dropped };
        if (value === undefined) {
          Reflect.deleteProperty(dropped, "appScripts");
        } else {
          dropped.appScripts = value;
        }
        const record = { ...result.record, dropped };
        fs.writeFileSync(
          path.join(dir, `n14-app-scripts-${name}.json.gz`),
          gzipSync(JSON.stringify(record))
        );
        fs.writeFileSync(
          path.join(dir, `n14-app-scripts-${name}.expect.json`),
          `${JSON.stringify({ row: "N14", expect: "app_scripts_unknown" })}\n`
        );
      }
    }
  }
);
