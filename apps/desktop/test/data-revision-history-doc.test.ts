import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "vitest";
import {
  DATA_REVISION_ATTRIBUTION,
  DATA_REVISION_BASE,
} from "../src/main/collectors/engine/data-revision.js";

const HISTORY_DOC = path.join(
  import.meta.dirname,
  "../../../docs/desktop-data-revision-history.md"
);

const LEDGER_FENCE = /^```text\n([\s\S]*?)^```/m;

const ENTRY_LINE = /^ *(\d+)(?:\. | — )/gm;

const OLDEST_REVISION = 1;

function ledgerRevisions(): number[] {
  const fenced = LEDGER_FENCE.exec(readFileSync(HISTORY_DOC, "utf8"));
  if (!fenced) {
    throw new Error(
      "docs/desktop-data-revision-history.md has no ```text ledger fence, so every assertion in this file would read an empty ledger and pass vacuously. Repoint LEDGER_FENCE if the doc's fence changed."
    );
  }
  return [...fenced[1].matchAll(ENTRY_LINE)].map((match) => Number(match[1]));
}

test("the ledger documents both revisions the app stamps", () => {
  for (const revision of [DATA_REVISION_BASE, DATA_REVISION_ATTRIBUTION]) {
    assert.ok(
      ledgerRevisions().includes(revision),
      `docs/desktop-data-revision-history.md has no entry for revision ${revision}. Bumping a data revision means appending the entry that says what changed and whether a rebuild is required.`
    );
  }
});

test("no ledger entry names a revision the app has never stamped", () => {
  const ahead = ledgerRevisions().filter(
    (revision) => revision > DATA_REVISION_ATTRIBUTION
  );
  assert.deepEqual(
    ahead,
    [],
    `docs/desktop-data-revision-history.md documents revisions ${ahead.join(", ")}, which no build stamps. DATA_REVISION_ATTRIBUTION is ${DATA_REVISION_ATTRIBUTION}.`
  );
});

test("the ledger still covers every revision the app has ever stamped", () => {
  const documented = new Set(ledgerRevisions());
  const missing: number[] = [];
  for (
    let revision = OLDEST_REVISION;
    revision <= DATA_REVISION_ATTRIBUTION;
    revision += 1
  ) {
    if (!documented.has(revision)) {
      missing.push(revision);
    }
  }
  assert.deepEqual(
    missing,
    [],
    `docs/desktop-data-revision-history.md is missing entries for revisions ${missing.join(", ")}.`
  );
});
