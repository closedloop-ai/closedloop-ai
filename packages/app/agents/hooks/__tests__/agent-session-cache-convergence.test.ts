import { describe, expect, it } from "vitest";
import {
  coveringPrefixes,
  excludedFamilies,
  isQueryKeyPrefixOf,
} from "../../../shared/query/list-cache-convergence";
import { MAIN_TRANSCRIPT_FILE_KEY } from "../../lib/session-transcript-href";
import {
  agentSessionAlwaysConvergePrefixes,
  agentSessionBroadConvergePrefixes,
  agentSessionCacheConvergence,
} from "../agent-session-cache-convergence";
import { agentSessionKeys } from "../agent-session-keys";

const SCOPE = "scope-under-test";
const SESSION_ID = "session-1";
const TRANSCRIPT_REASON_PATTERN = /content-addressed|rawSha256/i;

function sortedKeys(
  prefixes: readonly (readonly unknown[])[]
): readonly string[] {
  return prefixes.map((prefix) => JSON.stringify(prefix)).sort();
}

const EXPECTED_FAMILIES = [
  "all",
  "usages",
  "usage",
  "analyticsRoot",
  "analytics",
  "lists",
  "list",
  "pageDataRoot",
  "pageData",
  "details",
  "detail",
  "eventsPagesOf",
  "invocationTree",
  "collaborators",
  "activity",
  "eventsPages",
  "transcripts",
  "transcriptAccess",
  "transcriptFile",
];

describe("agentSessionCacheConvergence", () => {
  it("classifies every family the key object exposes, and no others", () => {
    expect(Object.keys(agentSessionKeys).sort()).toEqual(
      [...EXPECTED_FAMILIES].sort()
    );
    expect(Object.keys(agentSessionCacheConvergence).sort()).toEqual(
      [...EXPECTED_FAMILIES].sort()
    );
  });

  it("converges the list, summary, analytics, and combined page-data reads on every flush", () => {
    expect(sortedKeys(agentSessionAlwaysConvergePrefixes())).toEqual(
      sortedKeys([
        ["agent-sessions", "usage"],
        ["agent-sessions", "list"],
        ["agent-sessions", "analytics"],
        ["agent-sessions", "page-data"],
      ])
    );
  });

  it("sweeps only the detail prefix on a broad change", () => {
    expect(sortedKeys(agentSessionBroadConvergePrefixes())).toEqual(
      sortedKeys([["agent-sessions", "detail"]])
    );
  });

  it("never converges transcripts, and records a substantive why", () => {
    const excluded = excludedFamilies(agentSessionCacheConvergence);

    expect([...excluded.keys()]).toEqual(["transcripts"]);
    expect(excluded.get("transcripts")).toMatch(TRANSCRIPT_REASON_PATTERN);
  });

  it("reaches the analytics subtree, so the Repository facet fallback converges", () => {
    const analyticsKey = agentSessionKeys.analytics(SCOPE, {});

    expect(
      agentSessionAlwaysConvergePrefixes().some((prefix) =>
        isQueryKeyPrefixOf(prefix, analyticsKey)
      )
    ).toBe(true);
  });

  it("keeps the transcript subtree out of the converging set", () => {
    const converging = [
      ...agentSessionAlwaysConvergePrefixes(),
      ...agentSessionBroadConvergePrefixes(),
    ];
    const transcriptKey = agentSessionKeys.transcriptAccess(
      SESSION_ID,
      MAIN_TRANSCRIPT_FILE_KEY
    );

    expect(
      converging.some((prefix) => isQueryKeyPrefixOf(prefix, transcriptKey))
    ).toBe(false);
  });

  it("proves each exact key is actually reached by the prefix the CONTRACT claims covers it", () => {
    const sampleExactKeys: Readonly<Record<string, readonly unknown[]>> = {
      analytics: agentSessionKeys.analytics(SCOPE, {}),
      detail: agentSessionKeys.detail(SCOPE, SESSION_ID),
      eventsPagesOf: agentSessionKeys.eventsPagesOf(SCOPE, SESSION_ID),
      eventsPages: agentSessionKeys.eventsPages(SCOPE, SESSION_ID, "cursor"),
      invocationTree: agentSessionKeys.invocationTree(SCOPE, SESSION_ID),
      collaborators: agentSessionKeys.collaborators(SCOPE, SESSION_ID),
      activity: agentSessionKeys.activity(SCOPE, SESSION_ID),
      list: agentSessionKeys.list(SCOPE, {}),
      pageData: agentSessionKeys.pageData(SCOPE, {}),
      transcriptAccess: agentSessionKeys.transcriptAccess(
        SESSION_ID,
        MAIN_TRANSCRIPT_FILE_KEY
      ),
      transcriptFile: agentSessionKeys.transcriptFile(
        SESSION_ID,
        "file.jsonl",
        "sha"
      ),
      usage: agentSessionKeys.usage(SCOPE, {}),
    };
    const covering = coveringPrefixes(
      agentSessionKeys,
      agentSessionCacheConvergence
    );

    expect([...covering.keys()].sort()).toEqual(
      Object.keys(sampleExactKeys).sort()
    );
    for (const [familyName, prefix] of covering) {
      expect(isQueryKeyPrefixOf(prefix, sampleExactKeys[familyName])).toBe(
        true
      );
    }
  });

  it("keeps every family under the shared namespace root", () => {
    const root = agentSessionKeys.all;

    expect(root).toEqual(["agent-sessions"]);
    for (const prefix of [
      ...agentSessionAlwaysConvergePrefixes(),
      ...agentSessionBroadConvergePrefixes(),
    ]) {
      expect(isQueryKeyPrefixOf(root, prefix)).toBe(true);
    }
  });
});
