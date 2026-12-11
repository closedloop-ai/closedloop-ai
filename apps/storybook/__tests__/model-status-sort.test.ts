import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { SESSION_STATUS_LABELS } from "@repo/api/src/types/session-status-display";
import { describe, expect, it } from "vitest";
import { SESSION_ROWS } from "../stories/composites-v2/filtering-and-sorting-model/fixtures";
import { sortDemoRows } from "../stories/composites-v2/filtering-and-sorting-model/model";

const [base] = SESSION_ROWS;
if (!base) {
  throw new Error("Expected a session fixture row");
}
const ROWS = [
  { ...base, id: "s-1", status: SESSION_STATUS.INACTIVE },
  { ...base, id: "s-2", status: SESSION_STATUS.ACTIVE },
  { ...base, id: "s-3", status: SESSION_STATUS.ERROR },
];

function labels(rows: readonly { status: string }[]) {
  return rows.map(
    (row) =>
      SESSION_STATUS_LABELS[row.status as keyof typeof SESSION_STATUS_LABELS]
  );
}

describe("sortDemoRows by status", () => {
  it("orders by the status label rank ascending", () => {
    expect(labels(sortDemoRows(ROWS, "status", "asc"))).toEqual([
      SESSION_STATUS_LABELS[SESSION_STATUS.ERROR],
      SESSION_STATUS_LABELS[SESSION_STATUS.INACTIVE],
      SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE],
    ]);
  });

  it("reverses the label order descending", () => {
    const ascending = labels(sortDemoRows(ROWS, "status", "asc"));
    expect(labels(sortDemoRows(ROWS, "status", "desc"))).toEqual(
      [...ascending].reverse()
    );
  });

  it("does not reorder the input array", () => {
    const input = [...ROWS];
    sortDemoRows(input, "status", "asc");
    expect(input.map((row) => row.id)).toEqual(["s-1", "s-2", "s-3"]);
  });
});
