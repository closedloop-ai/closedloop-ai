import {
  OperationEvidenceOutcome,
  OperationKind,
} from "@repo/api/src/types/attribution-evidence";
import { describe, expect, it } from "vitest";
import {
  receiptContentChanged,
  receiptKindMatchesClaim,
  receiptOutcome,
  storedEvidenceOutcome,
  storedOperationKind,
} from "./receipt-outcome";

const DIGEST_A = "a".repeat(64);
const DIGEST_B = "b".repeat(64);

describe("receiptContentChanged", () => {
  it.each([
    {
      case: "no content before, none after",
      before: null,
      after: null,
      changed: false,
    },
    {
      case: "no content before, content after (a first content save)",
      before: null,
      after: DIGEST_A,
      changed: true,
    },
    {
      case: "content before, none after",
      before: DIGEST_A,
      after: null,
      changed: false,
    },
    {
      case: "equal content before and after",
      before: DIGEST_A,
      after: DIGEST_A,
      changed: false,
    },
    {
      case: "different content before and after",
      before: DIGEST_A,
      after: DIGEST_B,
      changed: true,
    },
  ])("$case is changed: $changed", ({ before, after, changed }) => {
    expect(
      receiptContentChanged({
        contentDigestBefore: before,
        contentDigestAfter: after,
      })
    ).toBe(changed);
  });
});

describe("receiptOutcome", () => {
  it.each([
    [OperationEvidenceOutcome.Committed, OperationEvidenceOutcome.Committed],
    [OperationEvidenceOutcome.NoOp, OperationEvidenceOutcome.NoOp],
    [OperationEvidenceOutcome.Rejected, OperationEvidenceOutcome.Rejected],
    [OperationEvidenceOutcome.Errored, OperationEvidenceOutcome.Ambiguous],
    ["unknown", OperationEvidenceOutcome.Ambiguous],
  ])("reads %s as %s", (stored, expected) => {
    expect(receiptOutcome(stored)).toBe(expected);
  });
});

describe("stored vocabulary readers", () => {
  it("keeps a known kind and reads any other as unsupported", () => {
    expect(storedOperationKind(OperationKind.Unsupported)).toBe(
      OperationKind.Unsupported
    );
    for (const kind of Object.values(OperationKind)) {
      expect(storedOperationKind(kind)).toBe(kind);
    }
    expect(storedOperationKind("new-kind")).toBe(OperationKind.Unsupported);
  });

  it("keeps a known evidence outcome and reads any other as ambiguous", () => {
    expect(storedEvidenceOutcome(OperationEvidenceOutcome.Errored)).toBe(
      OperationEvidenceOutcome.Errored
    );
    expect(storedEvidenceOutcome("new-outcome")).toBe(
      OperationEvidenceOutcome.Ambiguous
    );
  });
});

describe("receiptKindMatchesClaim", () => {
  const known = Object.values(OperationKind).find(
    (kind) => kind !== OperationKind.Unsupported
  ) as OperationKind;

  it("binds a claim naming no operation, whatever the receipt", () => {
    expect(receiptKindMatchesClaim(known, null)).toBe(true);
    expect(receiptKindMatchesClaim(known, undefined)).toBe(true);
  });

  it("binds a claim only to its own kind", () => {
    expect(receiptKindMatchesClaim(known, known)).toBe(true);
    expect(receiptKindMatchesClaim(known, OperationKind.Unsupported)).toBe(
      false
    );
  });

  it("reads an unknown receipt kind as unsupported before comparing", () => {
    expect(receiptKindMatchesClaim("new-kind", OperationKind.Unsupported)).toBe(
      true
    );
    expect(receiptKindMatchesClaim("new-kind", known)).toBe(false);
  });
});
