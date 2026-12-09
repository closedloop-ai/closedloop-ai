import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { expect, test } from "@playwright/test";
import type { LaunchRecord } from "../e2e/helpers/desktop-e2e-coverage-reduce";
import { runFixture } from "./launch";
import { allFailures, judgeQualificationLaunch } from "./oracle";
import { CONSUMER_FIXTURES_ENV } from "./qualification-env";
import { row } from "./rows";

test(
  "N10 a document dropped from the ledger",
  row("N10:dropped-document"),
  async () => {
    const result = await runFixture({ scenario: "basic" });
    expect(allFailures(result.verdict)).toEqual([]);
    const mutations: Record<string, (r: LaunchRecord) => void> = {
      "row-and-entry-dropped": (r) => {
        const ledger = r.status.documents;
        if (ledger) {
          ledger.rows = [];
          ledger.committed = 0;
          ledger.written = 0;
        }
        r.windows = [];
      },
      "row-dropped-summary-kept": (r) => {
        if (r.status.documents) {
          r.status.documents.rows = [];
        }
      },
    };
    for (const [name, mutate] of Object.entries(mutations)) {
      const record = structuredClone(result.record);
      mutate(record);
      const verdict = judgeQualificationLaunch({
        record,
        witnesses: result.witnesses,
        sources: result.sources,
      });
      expect(allFailures(verdict).length, name).toBeGreaterThan(0);
      const dir = process.env[CONSUMER_FIXTURES_ENV];
      if (dir) {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(
          path.join(dir, `n10-${name}.json.gz`),
          gzipSync(JSON.stringify(record))
        );
        fs.writeFileSync(
          path.join(dir, `n10-${name}.expect.json`),
          `${JSON.stringify({ row: "N10", expect: "documents_unaccounted" })}\n`
        );
      }
    }
  }
);
