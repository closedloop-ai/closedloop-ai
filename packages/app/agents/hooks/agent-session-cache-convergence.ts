import {
  CacheConvergence,
  type CacheConvergenceContract,
  convergingPrefixes,
} from "../../shared/query/list-cache-convergence";
import { agentSessionKeys } from "./agent-session-keys";

export const agentSessionCacheConvergence: CacheConvergenceContract<
  typeof agentSessionKeys
> = {
  all: { prefix: CacheConvergence.Root },

  lists: { prefix: CacheConvergence.Always },
  list: { coveredBy: "lists" },
  usages: { prefix: CacheConvergence.Always },
  usage: { coveredBy: "usages" },
  pageDataRoot: { prefix: CacheConvergence.Always },
  pageData: { coveredBy: "pageDataRoot" },

  details: { prefix: CacheConvergence.BroadOnly },
  detail: { coveredBy: "details" },

  // bridge therefore also REOPENS an exhausted `eventsPagesOf` walk at its last
  // page for each changed session, and resets every walk on a broad change
  // (`agent-sessions-live-bridge.tsx`).
  eventsPagesOf: { coveredBy: "details" },

  invocationTree: { coveredBy: "details" },

  collaborators: { coveredBy: "details" },

  activity: { coveredBy: "details" },
  eventsPages: { coveredBy: "details" },

  analyticsRoot: { prefix: CacheConvergence.Always },
  analytics: { coveredBy: "analyticsRoot" },

  transcripts: {
    prefix: CacheConvergence.Excluded,
    reason:
      "Content-addressed rather than corpus-derived: transcript bytes live in S3 and the parsed-file key folds in `rawSha256`, so a re-upload lands under a new key instead of needing the old one invalidated.",
  },
  transcriptAccess: { coveredBy: "transcripts" },
  transcriptFile: { coveredBy: "transcripts" },
};

export function agentSessionAlwaysConvergePrefixes() {
  return convergingPrefixes(
    agentSessionKeys,
    agentSessionCacheConvergence,
    CacheConvergence.Always
  );
}

export function agentSessionBroadConvergePrefixes() {
  return convergingPrefixes(
    agentSessionKeys,
    agentSessionCacheConvergence,
    CacheConvergence.BroadOnly
  );
}
