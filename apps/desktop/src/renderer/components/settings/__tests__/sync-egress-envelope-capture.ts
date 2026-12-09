import {
  AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
  type AgentComponentInvocationSyncPart,
} from "@repo/api/src/types/agent-component-invocation";
import {
  AgentSessionSyncMode,
  type SyncedComponent,
} from "@repo/api/src/types/agent-session";
import { ComponentSyncSendOutcome } from "../../../../main/agent-sync/agent-component-sync-dead-letter";
import { AgentComponentSyncLane } from "../../../../main/agent-sync/agent-session-sync-component-lane";
import type { SyncedAgentSession } from "../../../../main/agent-sync/agent-session-sync-contract";
import { resolvePendingChunkTransition } from "../../../../main/agent-sync/agent-session-sync-pending-chunks";
import type { DesktopAgentComponentsPayload } from "../../../../main/agent-sync/agent-session-sync-source";
import { createDesktopAgentSessionsClient } from "../../../../main/agent-sync/desktop-agent-sessions-client";
import { createDesktopAgentComponentInvocationsClient } from "../../../../main/dashboard/desktop-agent-component-invocations-client";
import { createDesktopComponentsClient } from "../../../../main/dashboard/desktop-components-client";

const PROBE_ORIGIN = "https://probe.invalid";
const PROBE_TOKEN = "probe-token";
const PROBE_COMPUTE_TARGET = "probe-compute-target";
const PROBE_AT = "2026-01-01T00:00:00.000Z";

function soleSerializedEnvelopeKeys(bodies: string[], label: string): string[] {
  if (bodies.length === 0) {
    throw new Error(
      `${label}: the production client serialized no request body — it short-circuited before its POST, so nothing was observed`
    );
  }
  const parsed: unknown = JSON.parse(bodies[0]);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(
      `${label}: serialized body is not a JSON object, so it has no envelope fields to enumerate`
    );
  }
  return Object.keys(parsed);
}

function captureFetch(): { fetchImpl: typeof fetch; bodies: string[] } {
  const bodies: string[] = [];
  const fetchImpl = ((_input: unknown, init?: RequestInit) => {
    const body = init?.body;
    if (typeof body === "string") {
      bodies.push(body);
    }
    return Promise.resolve(
      new Response(JSON.stringify({ success: true, data: {} }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
  }) as unknown as typeof fetch;
  return { fetchImpl, bodies };
}

export async function observeAgentSessionSyncBatchKeys(
  session: SyncedAgentSession
): Promise<string[]> {
  const transition = resolvePendingChunkTransition(
    {
      sessionId: session.externalSessionId,
      syncMode: AgentSessionSyncMode.Incremental,
      chunks: [session],
      compress: false,
      activityChunked: false,
    },
    true
  );
  if (transition.kind !== "send") {
    throw new Error(
      `AgentSessionSyncBatch: expected a sendable chunk transition, got "${transition.kind}"`
    );
  }
  const { fetchImpl, bodies } = captureFetch();
  await createDesktopAgentSessionsClient({
    fetch: fetchImpl,
    getAccessToken: () => Promise.resolve(PROBE_TOKEN),
    getApiOrigin: () => PROBE_ORIGIN,
  }).sendBatch(transition.batch, PROBE_COMPUTE_TARGET);
  return soleSerializedEnvelopeKeys(bodies, "AgentSessionSyncBatch");
}

export async function observeAgentComponentInvocationSyncBatchKeys(): Promise<
  string[]
> {
  const { fetchImpl, bodies } = captureFetch();
  await createDesktopAgentComponentInvocationsClient({
    fetch: fetchImpl,
    getAccessToken: () => Promise.resolve(PROBE_TOKEN),
    getApiOrigin: () => PROBE_ORIGIN,
    getComputeTargetId: () => PROBE_COMPUTE_TARGET,
  }).syncPart(buildProbeInvocationPart(), PROBE_COMPUTE_TARGET);
  return soleSerializedEnvelopeKeys(
    bodies,
    "AgentComponentInvocationSyncBatch"
  );
}

export async function observeDesktopAgentComponentsPayloadKeys(): Promise<
  string[]
> {
  let produced: DesktopAgentComponentsPayload | null = null;
  const lane = new AgentComponentSyncLane(
    {
      getSource: () => null,
      getSyncComputeTargetId: () => PROBE_COMPUTE_TARGET,
      listComponentCursorRows: () =>
        Promise.resolve([{ id: "probe-component", last_seen_at: PROBE_AT }]),
      loadComponentRows: () => Promise.resolve([buildProbeComponent()]),
      onComponentSyncBatchTelemetry: () => {},
      sendComponents: (payload) => {
        produced = payload;
        return Promise.resolve({
          outcome: ComponentSyncSendOutcome.Accepted,
          firstUnsentChunkIndex: null,
          chunkCount: 1,
        });
      },
    },
    { getSourceStateGeneration: () => 1, isStarted: () => true }
  );
  await lane.syncOnce();
  if (produced === null) {
    throw new Error(
      "DesktopAgentComponentsPayload: the component lane built no payload, so nothing was observed"
    );
  }
  const { fetchImpl, bodies } = captureFetch();
  await createDesktopComponentsClient({
    fetch: fetchImpl,
    getAccessToken: () => Promise.resolve(PROBE_TOKEN),
    getApiOrigin: () => PROBE_ORIGIN,
    getComputeTargetId: () => PROBE_COMPUTE_TARGET,
  }).sync(produced);
  return soleSerializedEnvelopeKeys(bodies, "DesktopAgentComponentsPayload");
}

function buildProbeComponent(): SyncedComponent {
  return {
    externalId: "probe-component",
    componentKind: AgentComponentInvocationKind.Skill,
    lastSeenAt: PROBE_AT,
  };
}

function buildProbeInvocationPart(): AgentComponentInvocationSyncPart {
  return {
    protocolVersion: AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
    externalSessionId: "probe-session",
    externalGenerationId: "probe-generation",
    sourceUpdatedAt: PROBE_AT,
    dataRevision: 1,
    sourceSequence: 1,
    partIndex: 0,
    partCount: 1,
    partHash: "probe-part-hash",
    items: [
      {
        externalInvocationId: "probe-invocation",
        sourceSessionId: "probe-session",
        kind: AgentComponentInvocationKind.Skill,
        componentKey: "probe-component-key",
        relationship: AgentComponentInvocationRelationship.Direct,
        invokedAt: PROBE_AT,
        sequence: 0,
        anchor: { kind: AgentComponentInvocationAnchorKind.Session },
        status: AgentComponentInvocationAttributionStatus.Matched,
        evidenceClass: AgentComponentInvocationEvidenceClass.CollectorSnapshot,
      },
    ],
  };
}
