import fs from "node:fs";
import path from "node:path";
import {
  type LedgerEvent,
  readLaunchLedger,
} from "../e2e/helpers/desktop-e2e-coverage-ledger-events";

export function rawLedger(rawCopy: string | null): {
  events: LedgerEvent[];
  budgetMs: number | null;
} {
  if (rawCopy === null || !fs.existsSync(path.join(rawCopy, "renderer"))) {
    throw new Error(`no raw launch copy at ${rawCopy}`);
  }
  const ledger = readLaunchLedger(rawCopy);
  if (ledger.events === null) {
    throw new Error(`the raw event log at ${rawCopy} did not parse`);
  }
  return { events: ledger.events, budgetMs: ledger.flush?.budgetMs ?? null };
}
