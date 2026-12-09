import { expect, test } from "@playwright/test";
import { documentStates, runFixture, writeConsumerFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";

const UNLISTED_WORKER =
  "apps/desktop/dist/main/coverage-qualification-unlisted-worker.js";
const DAEMON = "apps/desktop/dist/main/coverage-qualification-daemon.js";

test(
  "N13 (a) an unlisted nested worker entry and (b) an unreached dist/main chunk",
  row("N13:unlisted-code"),
  async () => {
    const result = await runFixture({ scenario: "unlistedCode" });
    expect(allFailures(result.verdict)).toEqual([]);
    expect(documentStates(result)).toEqual(["main:0 written"]);
    expect(result.record.status.processes?.main?.state).toBe("written");
    const holding = (p: string) =>
      result.record.processes
        .filter((proc) => proc.scripts.some((s) => s.path === p))
        .map((proc) => proc.kind);
    expect(holding(UNLISTED_WORKER)).toEqual(["nested"]);
    expect(holding(DAEMON)).toEqual(["unknown"]);
    writeConsumerFixture("n13-unlisted-code", result, {
      expect:
        "no loss; the closure makes the unlisted worker's and the daemon chunk's sources triggers",
    });
  }
);
