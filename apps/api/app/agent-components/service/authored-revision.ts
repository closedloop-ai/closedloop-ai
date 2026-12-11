import "server-only";

import { sha256Hex } from "@repo/api/src/definition-fingerprint";
import type { AgentComponentKind } from "@repo/api/src/types/agent-component";
import type {
  CreateAgentComponentRevisionRequest,
  CreateAgentComponentRevisionResponse,
} from "@repo/api/src/types/agent-component-revision";
import { Result, Status } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import { redactDefinitionBody } from "@repo/lib/security/redact-definition-content";
import {
  componentVersionKeyWhere,
  ensureDefinitionVersion,
} from "../../definition-registry/service";
import { AUTHORED_REVISION_SOURCE } from "../authored-revision-source";
import {
  decodeDetailRouteKey,
  resolveDetailIdentityScope,
} from "../content-hash-identity";
import { resolveVersionScopeKeys } from "./detail-version-history";

export type CreateAuthoredRevisionInput =
  CreateAgentComponentRevisionRequest & {
    organizationId: string;
    userId: string;
    slug: string;
  };

export function createAuthoredRevision(
  input: CreateAuthoredRevisionInput
): Promise<
  Result<CreateAgentComponentRevisionResponse, typeof Status.NotFound>
> {
  const identity = decodeDetailRouteKey(input.slug);
  if (!identity) {
    return Promise.resolve(Result.err(Status.NotFound));
  }
  const { organizationId } = input;
  const { kind } = identity;

  return withDb.tx(async (tx) => {
    const scope = await resolveDetailIdentityScope(
      tx,
      organizationId,
      kind,
      identity.fingerprint,
      identity.key
    );
    if (scope.orphanOnly) {
      return Result.err(Status.NotFound);
    }
    const familyWhere = componentVersionKeyWhere(
      organizationId,
      kind,
      resolveVersionScopeKeys(scope.keys, scope.key)
    );
    const parent = await tx.agentComponentVersion.findFirst({
      where: { ...familyWhere, contentHash: input.forkedFromHash },
      orderBy: [{ lastSeenAt: "desc" }, { id: "asc" }],
      select: {
        id: true,
        componentKind: true,
        componentKey: true,
        format: true,
      },
    });
    if (!parent) {
      return Result.err(Status.NotFound);
    }

    const body = redactDefinitionBody(input.content, kind);
    const contentHash = sha256Hex(body.content);
    const existing = await tx.agentComponentVersion.findFirst({
      where: { ...familyWhere, contentHash },
      select: { contentHash: true },
    });
    if (existing) {
      return Result.ok({ hash: existing.contentHash });
    }

    const now = new Date();
    const definitionVersionId = await ensureDefinitionVersion(tx, {
      organizationId,
      componentKind: kind as AgentComponentKind,
      storedComponentKind: parent.componentKind as AgentComponentKind,
      content: body.content,
      format: parent.format,
      observedAt: now,
      editorUserId: input.userId,
    });
    await tx.agentComponentVersion.upsert({
      where: {
        organizationId_componentKind_componentKey_source_contentHash: {
          organizationId,
          componentKind: parent.componentKind,
          componentKey: parent.componentKey,
          source: AUTHORED_REVISION_SOURCE,
          contentHash,
        },
      },
      create: {
        organizationId,
        componentKind: parent.componentKind,
        componentKey: parent.componentKey,
        source: AUTHORED_REVISION_SOURCE,
        contentHash,
        content: body.content,
        usageScopeHash: body.usageScopeHash ?? null,
        format: parent.format,
        definitionVersionId,
        forkedFromVersionId: parent.id,
        authoredById: input.userId,
        firstSeenAt: now,
        lastSeenAt: now,
      },
      update: {},
      select: { id: true },
    });
    return Result.ok({ hash: contentHash });
  });
}
