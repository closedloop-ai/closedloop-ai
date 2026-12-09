import type { DesktopClaudeCodeComponentTelemetryInput } from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import { seededOtelExternalInvocationId } from "../database/otel-seeded-invocation-candidate.js";
import type { DesktopPrismaReadClient } from "../database/prisma-client.js";
import { ClaudeCodeAttributionSource } from "./claude-code-otel-attribution.js";
import {
  indexInvocationsByName,
  OTEL_JOINABLE_INVOCATION_KINDS,
  transcriptAttributionFor,
} from "./claude-code-otel-invocation-attribution.js";
import { claudeCodeAttributionInputDigest } from "./claude-code-telemetry-attribution-input.js";

type StoredInvocation = {
  componentKind: string;
  componentKey: string;
  rawName: string | null;
  normalizedName: string | null;
  externalInvocationId: string;
};

export type ClaudeCodeComponentTranscriptVerdict = Pick<
  DesktopClaudeCodeComponentTelemetryInput,
  "agentTranscriptAttribution" | "skillTranscriptAttribution"
>;

export type ClaudeCodeTranscriptAttributionJudge = (tuple: {
  attributionSource: string;
  agentName: string | null;
  skillName: string | null;
}) => ClaudeCodeComponentTranscriptVerdict;

export async function loadTranscriptAttributionJudge(
  client: DesktopPrismaReadClient,
  sessionId: string
): Promise<{
  judge: ClaudeCodeTranscriptAttributionJudge | undefined;
  attributionDigest: string;
}> {
  const invocations: StoredInvocation[] =
    await client.agentComponentInvocation.findMany({
      where: {
        sessionId,
        componentKind: { in: [...OTEL_JOINABLE_INVOCATION_KINDS] },
      },
      select: {
        componentKind: true,
        componentKey: true,
        rawName: true,
        normalizedName: true,
        externalInvocationId: true,
      },
    });
  const hasInvocation =
    invocations.length > 0 || (await hasAnyInvocation(client, sessionId));
  const attributionDigest = claudeCodeAttributionInputDigest(sessionId, {
    hasInvocation,
    joinable: invocations,
  });
  if (!hasInvocation) {
    return { judge: undefined, attributionDigest };
  }
  const byName = indexInvocationsByName(invocations);
  const isSeated = (invocation: StoredInvocation) =>
    invocation.externalInvocationId ===
    seededOtelExternalInvocationId(
      sessionId,
      invocation.componentKind,
      invocation.componentKey
    );
  const judge: ClaudeCodeTranscriptAttributionJudge = (tuple) => {
    if (tuple.attributionSource !== ClaudeCodeAttributionSource.HarnessOtel) {
      return {};
    }
    const agent = transcriptAttributionFor(
      "agent_name",
      tuple.agentName,
      byName,
      isSeated
    );
    const skill = transcriptAttributionFor(
      "skill_name",
      tuple.skillName,
      byName,
      isSeated
    );
    return {
      ...(agent === undefined ? {} : { agentTranscriptAttribution: agent }),
      ...(skill === undefined ? {} : { skillTranscriptAttribution: skill }),
    };
  };
  return { judge, attributionDigest };
}

async function hasAnyInvocation(
  client: DesktopPrismaReadClient,
  sessionId: string
): Promise<boolean> {
  const row = await client.agentComponentInvocation.findFirst({
    where: { sessionId },
    select: { id: true },
  });
  return row !== null;
}
