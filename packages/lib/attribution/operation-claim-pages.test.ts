import {
  MAX_SYNCED_OPERATION_CLAIMS,
  OperationKind,
} from "@repo/api/src/types/attribution-evidence";
import {
  OPERATION_EVIDENCE_MAX_CLAIM_BYTES,
  type OperationClaim,
  OperationClaimSource,
} from "@repo/api/src/types/operation-claims";
import { describe, expect, it } from "vitest";
import { operationClaimPages } from "./operation-claim-pages";

function write(key: string, padding = 0): OperationClaim {
  return {
    claimKey: key,
    source: OperationClaimSource.ClosedloopMcp,
    toolName: "create-document-version",
    operationKind: OperationKind.CreateVersion,
    ...(padding > 0
      ? {
          nestedReferenceSlugs: Array.from(
            { length: padding },
            (_, i) => `PRD-${i + 100_000}`
          ),
        }
      : {}),
  };
}

function read(key: string): OperationClaim {
  return {
    claimKey: key,
    source: OperationClaimSource.ClosedloopMcp,
    toolName: "get-document",
    operationKind: OperationKind.Read,
  };
}

function reference(key: string): OperationClaim {
  return {
    claimKey: key,
    source: OperationClaimSource.Reference,
    referenceSlug: "ISS-1",
  };
}

function bytes(claims: readonly OperationClaim[]): number {
  return new TextEncoder().encode(JSON.stringify(claims)).length;
}

describe("operationClaimPages", () => {
  it("puts every claim on exactly one page, each page within one snapshot's caps", () => {
    const claims = Array.from({ length: 1200 }, (_, i) =>
      i % 3 === 0 ? read(`r${i}`) : write(`w${i}`, 4)
    );

    const pages = operationClaimPages(claims);

    expect(pages.length).toBeGreaterThan(2);
    expect(
      pages
        .flat()
        .map((claim) => claim.claimKey)
        .sort()
    ).toEqual(claims.map((claim) => claim.claimKey).sort());
    for (const page of pages) {
      expect(page.length).toBeLessThanOrEqual(MAX_SYNCED_OPERATION_CLAIMS);
      expect(bytes(page)).toBeLessThanOrEqual(
        OPERATION_EVIDENCE_MAX_CLAIM_BYTES
      );
    }
  });

  it("pages a session's writes the same with its reads as without them", () => {
    const writes = Array.from({ length: 400 }, (_, i) => write(`w${i}`, 4));
    const claims = [
      ...Array.from({ length: 400 }, (_, i) => read(`r${i}`)),
      ...writes,
    ];

    const pages = operationClaimPages(claims);
    const order = new Map(claims.map((claim, index) => [claim, index]));

    expect(
      pages
        .map((page) => page.filter((claim) => claim.claimKey.startsWith("w")))
        .filter((page) => page.length > 0)
    ).toEqual(operationClaimPages(writes));
    expect(pages.flat()).toHaveLength(claims.length);
    for (const page of pages) {
      const indexes = page.map((claim) => order.get(claim) ?? -1);
      expect(indexes).toEqual([...indexes].sort((a, b) => a - b));
    }
  });

  it("pages every claim past 100 pages", () => {
    // ISS-14597: claims stopped at 100 pages. Each write is about 2.6 KB, so a
    // page holds about 18 and these need more than 100 pages.
    const writes = Array.from({ length: 2000 }, (_, i) => write(`w${i}`, 200));
    const references = Array.from({ length: 10 }, (_, i) =>
      reference(`ref${i}`)
    );

    const pages = operationClaimPages([...references, ...writes]);

    expect(pages.length).toBeGreaterThan(100);
    expect(
      pages
        .flat()
        .map((claim) => claim.claimKey)
        .sort()
    ).toEqual([...references, ...writes].map((claim) => claim.claimKey).sort());
  });

  it("leaves a claim no page can hold on no page, and pages the smaller ones after it", () => {
    const oversized = write("huge", 5000);
    const claims = [oversized, write("w1"), write("w2")];

    expect(bytes([oversized])).toBeGreaterThan(
      OPERATION_EVIDENCE_MAX_CLAIM_BYTES
    );
    expect(
      operationClaimPages(claims).map((page) =>
        page.map((claim) => claim.claimKey)
      )
    ).toEqual([["w1", "w2"]]);
  });

  it("pages nothing for no claims", () => {
    expect(operationClaimPages([])).toEqual([]);
  });
});
