import { expect, test } from "@playwright/test";
import { runFixture, writeConsumerFixture } from "./launch";
import { type RaceRegistration, repetitions, row } from "./rows";

export const W2_RACE: RaceRegistration = { passRate: 1, minimumRuns: 10 };
const DELAYS_MS = [
  ["W2:delay-0ms", 0],
  ["W2:delay-1ms", 1],
  ["W2:delay-2ms", 2],
  ["W2:delay-5ms", 5],
  ["W2:delay-10ms", 10],
  ["W2:delay-30ms", 30],
] as const;

for (const rep of repetitions()) {
  for (const [id, delay] of DELAYS_MS) {
    test(
      `W2 start ${delay} ms after the first commit, repetition ${rep}`,
      row(id, W2_RACE),
      async () => {
        const result = await runFixture({
          scenario: "basic",
          knobs: { startDelayMs: delay },
        });
        expect(result.verdict.failures).toEqual([]);
        expect(result.record.status.faultKnobs).toEqual({
          startDelayMs: delay,
        });
        for (const doc of result.verdict.documents) {
          const silentMiss =
            doc.state === "written" &&
            doc.failures.length > 0 &&
            !doc.missVisible;
          expect(
            silentMiss,
            `${doc.window}:${doc.document} ${doc.failures.join("; ")}`
          ).toBe(false);
        }
        writeConsumerFixture(`w02-delay-${delay}ms-rep${rep}`, result, {
          expect:
            "complete only when the oracle holds; every miss reads late, unproven or windows_empty; fault_knobs_set",
          oracleHolds: result.verdict.documents.every(
            (d) => d.failures.length === 0
          ),
        });
      }
    );
  }
}
