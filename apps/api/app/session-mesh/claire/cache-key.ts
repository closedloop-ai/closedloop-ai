import { createHash } from "node:crypto";
import { stableStringify } from "@closedloop-ai/loops-api/stable-stringify";
import {
  ClaireAccessScope,
  type ClaireDependency,
  type ClaireSourceIdentity,
  type ClaireWorkspace,
} from "@repo/api/src/types/claire";

const CACHE_KEY_VERSION = 1;

export type ClaireKeyInput = {
  organizationId: string;
  accessScope: ClaireAccessScope;
  userId: string;
  analysis: { type: string; version: number };
  workspace: ClaireWorkspace;
  sources: readonly ClaireSourceIdentity[];
  dependencies: readonly ClaireDependency[];
};

export function deriveClaireCacheKey(input: ClaireKeyInput): string {
  const { workspace } = input;
  return sha256(
    stableStringify({
      version: CACHE_KEY_VERSION,
      tenant: {
        organizationId: input.organizationId,
        accessScope: input.accessScope,
        principal:
          input.accessScope === ClaireAccessScope.Author ? input.userId : null,
      },
      analysis: { type: input.analysis.type, version: input.analysis.version },
      workspace: {
        repository: workspace.repository,
        revision: workspace.revision,
        dirty: workspace.dirty,
        dirtyStateHash: workspace.dirtyStateHash ?? null,
        configurationHash: workspace.configurationHash,
        directories: [...new Set(workspace.directories)].sort(compareText),
      },
      sources: [...input.sources].sort(
        (a, b) =>
          compareText(a.path, b.path) ||
          compareText(a.contentHash, b.contentHash)
      ),
      dependencies: [...input.dependencies].sort(
        (a, b) =>
          compareText(a.name, b.name) || compareText(a.version, b.version)
      ),
    })
  );
}

/** A dirty tree with no fingerprint of its changes cannot be told apart from any other dirty tree at the same revision. */
export function isClaireWorkspaceVerifiable(workspace: ClaireWorkspace) {
  return !workspace.dirty || workspace.dirtyStateHash !== undefined;
}

export function claireLookupKeys(input: Omit<ClaireKeyInput, "accessScope">) {
  return [
    deriveClaireCacheKey({
      ...input,
      accessScope: ClaireAccessScope.Organization,
    }),
    deriveClaireCacheKey({ ...input, accessScope: ClaireAccessScope.Author }),
  ];
}

export function clairePayloadHash(payload: {
  result: unknown;
  evidence: unknown;
  summary: string;
}): string {
  return sha256(stableStringify(payload));
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function compareText(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}
