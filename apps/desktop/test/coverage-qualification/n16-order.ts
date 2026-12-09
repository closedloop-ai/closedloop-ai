import type { LedgerEvent } from "../e2e/helpers/desktop-e2e-coverage-ledger-events";
import type { LaunchStatus } from "../e2e/helpers/desktop-e2e-coverage-reduce";

export const N16_ORDER_ANNOTATION = "n16-order";
export const N16_TAKEN_DOCUMENT = 30;

export type N16Order = "take-first" | "raced";
export type N16Swap = "same-site" | "cross-site";
type Leftover = NonNullable<LaunchStatus["droppedLeftovers"]>[number];
const MAIN_WRITTEN = /^main:(\d+) written$/;

export function n16Order(
  events: readonly LedgerEvent[],
  main: number | undefined
): N16Order {
  const onMain = events
    .filter((e) => "wc" in e && e.wc === main)
    .sort((a, b) => a.seq - b.seq);
  const issued = onMain.find((e) => e.ev === "take_issued");
  if (issued?.ev !== "take_issued") {
    throw new Error("no take_issued for the main window");
  }
  const after = onMain.filter((e) => e.seq > issued.seq);
  const result = after.find((e) => e.ev === "take_result");
  const clear = after.find(
    (e) => e.ev === "ctx_cleared" || e.ev === "did_navigate" || e.ev === "gone"
  );
  const takeFirst =
    result?.ev === "take_result" &&
    issued.pid !== null &&
    result.pid === issued.pid &&
    (clear === undefined || result.seq < clear.seq);
  return takeFirst ? "take-first" : "raced";
}

export function n16Failures(
  order: N16Order,
  swap: N16Swap,
  states: readonly string[],
  leftovers: readonly Leftover[],
  main: number | undefined
): string[] {
  const taken = N16_TAKEN_DOCUMENT;
  const stateOf = (doc: number) =>
    states.find((s) => s.startsWith(`main:${doc} `));
  const failures: string[] = [];
  const shown = JSON.stringify(leftovers);
  if (order === "take-first") {
    const stray = leftovers.filter(
      (l) =>
        l.window !== main ||
        l.document >= taken ||
        stateOf(l.document) !== `main:${l.document} replaced`
    );
    if (stray.length > 0) {
      failures.push(
        `take-first: leftovers outside replaced documents before ${taken}: ${shown}`
      );
    }
    const live = stateOf(taken);
    if (
      live !== `main:${taken} written` &&
      live !== `main:${taken} context_id_reused`
    ) {
      failures.push(
        `take-first: document ${taken} is ${live}, not written or context_id_reused`
      );
    }
    const later = states.filter((s) => {
      const m = MAIN_WRITTEN.exec(s);
      return m !== null && Number(m[1]) > taken;
    });
    if (later.length > 0) {
      failures.push(
        `take-first: a document after ${taken} is written: ${later.join(", ")}`
      );
    }
    return failures;
  }
  if (swap === "same-site") {
    if (leftovers.some((l) => l.document < taken)) {
      failures.push(
        `raced same-site: leftovers before document ${taken}: ${shown}`
      );
    }
    if (stateOf(taken) !== `main:${taken} replaced`) {
      failures.push(
        `raced same-site: document ${taken} is ${stateOf(taken)}, not replaced`
      );
    }
    if ((leftovers.find((l) => l.document === taken)?.scripts ?? 0) <= 0) {
      failures.push(
        `raced same-site: no leftovers in document ${taken}: ${states.join(", ")}`
      );
    }
    return failures;
  }
  if (stateOf(taken) !== `main:${taken} take_raced_navigation`) {
    failures.push(
      `raced cross-site: document ${taken} is ${stateOf(taken)}, not take_raced_navigation`
    );
  }
  if (leftovers.length > 0) {
    failures.push(`raced cross-site: leftovers ${shown}, expected none`);
  }
  return failures;
}
