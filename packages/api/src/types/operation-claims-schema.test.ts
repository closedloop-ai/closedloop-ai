import { describe, expect, it } from "vitest";
import { LEGACY_SESSION_SYNC_CHUNK_BUDGET } from "./agent-session.ts";
import {
  MAX_SYNCED_OPERATION_CLAIMS,
  OperationKind,
} from "./attribution-evidence.ts";
import { OperationClaimSource, ToolResultState } from "./operation-claims.ts";
import {
  sessionOperationEvidenceSchema,
  storedSessionOperationEvidenceSchema,
} from "./operation-claims-schema.ts";

const DIGEST = "a".repeat(64);
const COVERAGE = {
  harness: "claude",
  harnessVersion: "2.1.296",
  evidencePathSupported: true,
  closedloopMcpCalls: 1,
  shellCallsWithOperationIds: 0,
  directApiShellCommands: 0,
  unsupportedToolNames: {},
  claimsDroppedByCap: 0,
};
const CLAIM = {
  claimKey: "claude:toolu_1",
  source: OperationClaimSource.ClosedloopMcp,
  toolName: "get-document",
  operationKind: OperationKind.Read,
  resultState: ToolResultState.Present,
  inputTargets: [{ key: "documentId", slug: "PLN-1" }],
};

describe("sessionOperationEvidenceSchema", () => {
  it("parses a snapshot and its claims", () => {
    const parsed = sessionOperationEvidenceSchema.parse({
      extractorVersion: 1,
      digest: DIGEST,
      coverage: COVERAGE,
      claims: [CLAIM],
    });

    expect(parsed).toEqual({
      extractorVersion: 1,
      digest: DIGEST,
      coverage: COVERAGE,
      claims: [CLAIM],
      unparsedClaims: 0,
    });
  });

  it("drops a claim it cannot parse on its own and counts it", () => {
    const parsed = sessionOperationEvidenceSchema.parse({
      extractorVersion: 2,
      digest: DIGEST,
      coverage: COVERAGE,
      claims: [
        CLAIM,
        { ...CLAIM, claimKey: "claude:toolu_2", source: "futureSource" },
        { claimKey: 7 },
      ],
    });

    expect(parsed.claims).toEqual([CLAIM]);
    expect(parsed.unparsedClaims).toBe(2);
  });

  it("keeps a claim carrying more than 200 operation ids and nested slugs", () => {
    const claim = {
      ...CLAIM,
      operationIds: Array.from({ length: 201 }, (_, i) => `clop_${i}`),
      nestedReferenceSlugs: Array.from({ length: 201 }, (_, i) => `ISS-${i}`),
    };
    const parsed = sessionOperationEvidenceSchema.parse({
      extractorVersion: 1,
      digest: DIGEST,
      coverage: COVERAGE,
      claims: [claim],
    });

    expect(parsed.claims).toEqual([claim]);
    expect(parsed.unparsedClaims).toBe(0);
  });

  it("drops a claim repeating an earlier claim's key and counts it", () => {
    const parsed = sessionOperationEvidenceSchema.parse({
      extractorVersion: 1,
      digest: DIGEST,
      coverage: COVERAGE,
      claims: [CLAIM, { ...CLAIM, toolName: "list-documents" }],
    });

    expect(parsed.claims).toEqual([CLAIM]);
    expect(parsed.unparsedClaims).toBe(1);
  });

  it("rejects a snapshot whose own fields are malformed", () => {
    for (const snapshot of [
      { extractorVersion: 1, digest: "short", coverage: COVERAGE, claims: [] },
      { extractorVersion: 1, digest: DIGEST, coverage: {}, claims: [] },
    ]) {
      expect(sessionOperationEvidenceSchema.safeParse(snapshot).success).toBe(
        false
      );
    }
  });

  it("keeps the first claims up to the cap and counts the rest", () => {
    const parsed = sessionOperationEvidenceSchema.parse({
      extractorVersion: 1,
      digest: DIGEST,
      coverage: COVERAGE,
      claims: Array.from(
        { length: MAX_SYNCED_OPERATION_CLAIMS + 2 },
        (_, i) => ({
          ...CLAIM,
          claimKey: `claude:toolu_${i}`,
        })
      ),
    });

    expect(parsed.claims).toHaveLength(MAX_SYNCED_OPERATION_CLAIMS);
    expect(parsed.claims.at(-1)?.claimKey).toBe(
      `claude:toolu_${MAX_SYNCED_OPERATION_CLAIMS - 1}`
    );
    expect(parsed.unparsedClaims).toBe(2);
  });

  it("round-trips a claim with candidate requests, and one from an older Desktop without them (ISS-12552)", () => {
    const withCandidates = {
      ...CLAIM,
      claimKey: "codex:exec-1",
      candidateRequestKeys: [
        "codex.response.id:resp_1",
        "codex.response.id:resp_2",
      ],
    };
    const parsed = sessionOperationEvidenceSchema.parse(
      JSON.parse(
        JSON.stringify({
          extractorVersion: 4,
          digest: DIGEST,
          coverage: COVERAGE,
          claims: [withCandidates, CLAIM],
        })
      )
    );

    expect(parsed.claims).toEqual([withCandidates, CLAIM]);
    expect(parsed.claims[1]).not.toHaveProperty("candidateRequestKeys");
    expect(parsed.unparsedClaims).toBe(0);
  });
});

describe("operation evidence pages (ISS-14508)", () => {
  const snapshot = {
    extractorVersion: 4,
    digest: DIGEST,
    coverage: COVERAGE,
    claims: [CLAIM],
  };

  it("keeps a page marker a paged sync produces", () => {
    // ISS-14597: a total past 100 was read as absent.
    for (const page of [
      { index: 1, total: 3 },
      { index: 0, total: 101 },
    ]) {
      expect(
        sessionOperationEvidenceSchema.parse({ ...snapshot, page }).page
      ).toEqual(page);
    }
  });

  it("reads a page marker no paged sync produces as absent, keeping the snapshot", () => {
    for (const page of [
      { index: 3, total: 3 },
      { index: 0, total: 1 },
      { index: 0, total: Number.MAX_SAFE_INTEGER + 1 },
      { index: -1, total: 2 },
      { index: "0", total: 2 },
      "first",
    ]) {
      const parsed = sessionOperationEvidenceSchema.parse({
        ...snapshot,
        page,
      });
      expect(parsed.page).toBeUndefined();
      expect(parsed.claims).toHaveLength(1);
    }
  });

  it("ISS-14798 reads a stored snapshot past the former 100-page claim cap whole", () => {
    const claims = Array.from(
      {
        length:
          MAX_SYNCED_OPERATION_CLAIMS * (LEGACY_SESSION_SYNC_CHUNK_BUDGET + 1),
      },
      (_, i) => ({ ...CLAIM, claimKey: `claude:toolu_${i}` })
    );

    const stored = storedSessionOperationEvidenceSchema.parse({
      ...snapshot,
      claims,
    });

    expect(stored.claims).toHaveLength(claims.length);
    expect(stored.unparsedClaims).toBe(0);
    expect(
      sessionOperationEvidenceSchema.parse({ ...snapshot, claims }).claims
    ).toHaveLength(MAX_SYNCED_OPERATION_CLAIMS);
  });

  it("reads a stored snapshot past the old page budget's claims whole", () => {
    const oldPageBudget = 100;
    const claims = Array.from(
      { length: oldPageBudget * MAX_SYNCED_OPERATION_CLAIMS + 1 },
      (_, i) => ({ ...CLAIM, claimKey: `claude:toolu_${i}` })
    );

    const stored = storedSessionOperationEvidenceSchema.parse({
      ...snapshot,
      claims,
    });

    expect(stored.claims).toHaveLength(claims.length);
    expect(stored.unparsedClaims).toBe(0);
  });
});

it("ISS-14798 accepts page positions beyond the old 100-part ceiling", () => {
  const page = { index: 100, total: 101 };
  const parsed = sessionOperationEvidenceSchema.parse({
    extractorVersion: 4,
    digest: DIGEST,
    coverage: COVERAGE,
    claims: [CLAIM],
    page,
  });
  expect(parsed.page).toEqual(page);
  expect(parsed.coverage.claimsDroppedByCap).toBe(COVERAGE.claimsDroppedByCap);
});
