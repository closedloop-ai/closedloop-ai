import {
  embeddedBodyDigest,
  harnessEmbeddedDefinitionBody,
} from "@repo/api/src/agent-component-embedded-body";
import { usageScopeHashForContent } from "@repo/api/src/agent-component-usage-scope";
import { NORMALIZER_CONTRACT_VERSION } from "@repo/api/src/definition-fingerprint";
import {
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
} from "@repo/api/src/types/agent-component-invocation";
import { sha256Hex } from "../packs/definition-variant-fold.js";
import type { AgentComponentInvocationCandidate } from "./component-invocation-row-writer.js";
import type { Prisma } from "./generated/client.js";

export type RevisionBindingFields = Pick<
  AgentComponentInvocationCandidate,
  | "componentKind"
  | "componentKey"
  | "evidenceClass"
  | "evidencePointer"
  | "definitionHash"
  | "normalizerContractVersion"
  | "definitionContent"
  | "localComponentVersionId"
  | "attributionStatus"
>;

type StoredRevision = { id: string; bodyDigest: string };

export type RevisionFamilyCache = Map<string, StoredRevision[]>;

type RevisionRow = { id: string; content_hash: string };

const revisionDigestMemo = new Map<string, string | null>();
const REVISION_DIGEST_MEMO_CAP = 20_000;

export async function bindTranscriptEvidenceToRevisions(
  tx: Pick<Prisma.TransactionClient, "$queryRawUnsafe">,
  candidates: readonly RevisionBindingFields[],
  cache: RevisionFamilyCache = new Map()
): Promise<void> {
  for (const candidate of candidates) {
    if (
      candidate.evidenceClass !==
      AgentComponentInvocationEvidenceClass.TranscriptSnapshot
    ) {
      continue;
    }
    const bodyDigest = transcriptBodyDigest(candidate);
    const matches =
      bodyDigest === null
        ? []
        : (await familyRevisions(tx, cache, candidate)).filter(
            (revision) => revision.bodyDigest === bodyDigest
          );
    const match = matches.length === 1 ? (matches[0] ?? null) : null;
    applyBinding(
      candidate,
      bodyDigest,
      match ? await revisionContent(tx, match.id) : null
    );
  }
}

function transcriptBodyDigest(candidate: RevisionBindingFields): string | null {
  const recorded = candidate.evidencePointer?.embeddedBodyHash;
  if (recorded) {
    return recorded;
  }
  if (candidate.definitionContent !== null) {
    return embeddedBodyDigest(
      candidate.definitionContent,
      candidate.componentKind
    );
  }
  return candidate.definitionHash;
}

async function familyRevisions(
  tx: Pick<Prisma.TransactionClient, "$queryRawUnsafe">,
  cache: RevisionFamilyCache,
  candidate: RevisionBindingFields
): Promise<StoredRevision[]> {
  const familyKey = `${candidate.componentKind}\u0000${candidate.componentKey}`;
  const cached = cache.get(familyKey);
  if (cached) {
    return cached;
  }
  const rows = await tx.$queryRawUnsafe<RevisionRow[]>(
    `SELECT id, content_hash FROM agent_component_versions
      WHERE component_kind = $1 AND component_key = $2 AND source = ''
        AND content IS NOT NULL`,
    candidate.componentKind,
    candidate.componentKey
  );
  const revisions: StoredRevision[] = [];
  for (const row of rows) {
    const bodyDigest = await revisionBodyDigest(
      tx,
      row,
      candidate.componentKind
    );
    if (bodyDigest !== null) {
      revisions.push({ id: row.id, bodyDigest });
    }
  }
  cache.set(familyKey, revisions);
  return revisions;
}

async function revisionBodyDigest(
  tx: Pick<Prisma.TransactionClient, "$queryRawUnsafe">,
  row: RevisionRow,
  kind: string
): Promise<string | null> {
  const memoKey = `${row.id}\u0000${row.content_hash}`;
  const memo = revisionDigestMemo.get(memoKey);
  if (memo !== undefined) {
    return memo;
  }
  const content = (await revisionContent(tx, row.id))?.content ?? null;
  const digest =
    content !== null && sha256Hex(content) === row.content_hash
      ? embeddedBodyDigest(harnessEmbeddedDefinitionBody(content), kind)
      : null;
  if (revisionDigestMemo.size >= REVISION_DIGEST_MEMO_CAP) {
    revisionDigestMemo.clear();
  }
  revisionDigestMemo.set(memoKey, digest);
  return digest;
}

async function revisionContent(
  tx: Pick<Prisma.TransactionClient, "$queryRawUnsafe">,
  id: string
): Promise<{ id: string; content: string } | null> {
  const rows = await tx.$queryRawUnsafe<{ content: string | null }[]>(
    "SELECT content FROM agent_component_versions WHERE id = $1",
    id
  );
  const content = rows[0]?.content;
  return content == null ? null : { id, content };
}

function applyBinding(
  candidate: RevisionBindingFields,
  bodyDigest: string | null,
  revision: { id: string; content: string } | null
): void {
  if (bodyDigest !== null) {
    candidate.evidencePointer = {
      ...(candidate.evidencePointer ?? {}),
      embeddedBodyHash: bodyDigest,
    };
  }
  const ambiguous =
    candidate.attributionStatus ===
    AgentComponentInvocationAttributionStatus.Ambiguous;
  if (revision) {
    candidate.definitionHash = usageScopeHashForContent(
      revision.content,
      candidate.componentKind
    );
    candidate.normalizerContractVersion = NORMALIZER_CONTRACT_VERSION;
    candidate.definitionContent = revision.content;
    candidate.localComponentVersionId = revision.id;
    if (!ambiguous) {
      candidate.attributionStatus =
        AgentComponentInvocationAttributionStatus.Matched;
    }
    return;
  }
  candidate.definitionHash = null;
  candidate.normalizerContractVersion = null;
  candidate.definitionContent = null;
  candidate.localComponentVersionId = null;
  if (!ambiguous) {
    candidate.attributionStatus =
      AgentComponentInvocationAttributionStatus.Unresolved;
  }
}
