import {
  embeddedBodyDigest,
  harnessEmbeddedDefinitionBody,
} from "@repo/api/src/agent-component-embedded-body";
import { usageScopeHashForContent } from "@repo/api/src/agent-component-usage-scope";
import { sha256Hex } from "@repo/api/src/definition-fingerprint";

export type TwinRevisionRow = {
  id: string;
  organizationId: string;
  componentKind: string;
  componentKey: string;
  source: string;
  contentHash: string;
  content: string;
};

export type TwinRevisionReferenceRow = TwinRevisionRow & {
  usageScopeHash: string | null;
  definitionVersionId: string | null;
  definitionVersion: { definitionHash: string } | null;
};

export type TwinRevisionTarget = Omit<TwinRevisionRow, "id" | "content"> & {
  revisionUsageHash: string;
  wholeFileContent?: string;
};

export type IdentifiedTwin = {
  twin: TwinRevisionReferenceRow;
  sharedHashes: ReadonlySet<string>;
};

export type TwinReference = {
  twin: Omit<TwinRevisionReferenceRow, "id">;
  sharedHashes: ReadonlySet<string>;
};

function twinTargetOf(
  row: Omit<TwinRevisionRow, "id">
): TwinRevisionTarget | null {
  if (!isVerifiedWholeFile(row)) {
    return null;
  }
  const { content } = row;
  return {
    organizationId: row.organizationId,
    componentKind: row.componentKind,
    componentKey: row.componentKey,
    source: row.source,
    contentHash: embeddedBodyDigest(
      harnessEmbeddedDefinitionBody(content),
      row.componentKind
    ),
    revisionUsageHash:
      usageScopeHashForContent(content, row.componentKind) ?? "",
  };
}

export function isTwinAt(
  candidate: Omit<TwinRevisionRow, "id">,
  target: TwinRevisionTarget
): boolean {
  return (
    candidate.organizationId === target.organizationId &&
    candidate.componentKind === target.componentKind &&
    candidate.componentKey === target.componentKey &&
    candidate.source === target.source &&
    candidate.contentHash === target.contentHash &&
    (target.wholeFileContent === undefined ||
      candidate.content === target.wholeFileContent) &&
    !isVerifiedWholeFile(candidate)
  );
}

export function twinReferenceHashes({
  twin,
  sharedHashes,
}: TwinReference): string[] {
  const hashes = new Set<string>([twin.contentHash]);
  for (const hash of [
    twin.usageScopeHash,
    usageScopeHashForContent(twin.content, twin.componentKind),
    twin.definitionVersion?.definitionHash,
  ]) {
    if (hash) {
      hashes.add(hash);
    }
  }
  return [...hashes].filter((hash) => !sharedHashes.has(hash));
}

function isVerifiedWholeFile(row: Omit<TwinRevisionRow, "id">): boolean {
  return sha256Hex(row.content) === row.contentHash;
}

export function twinTargetsOf(
  row: Omit<TwinRevisionRow, "id">
): TwinRevisionTarget[] {
  const bodyTarget = twinTargetOf(row);
  if (bodyTarget === null) {
    return [];
  }
  const wholeFileHash = bodyTarget.revisionUsageHash;
  if (!wholeFileHash || wholeFileHash === bodyTarget.contentHash) {
    return [bodyTarget];
  }
  return [
    bodyTarget,
    {
      ...bodyTarget,
      contentHash: wholeFileHash,
      wholeFileContent: row.content,
    },
  ];
}
