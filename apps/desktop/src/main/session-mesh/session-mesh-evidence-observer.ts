import type { SessionMeshDeliveryEvidence } from "@repo/api/src/types/session-mesh-evidence";
import { SessionMeshEvidenceArm } from "@repo/api/src/types/session-mesh-evidence";
import { z } from "zod";
import {
  extractSessionMeshSubjects,
  sessionMeshObservedToolText,
} from "./session-mesh-send-message-relevance.js";

const MAX_TRACKED_AGENTS = 500;
const MAX_TRACKED_SUBJECTS = 40;
const MAX_HISTORY_TOKENS = 400;
const OBSERVATION_TTL_MS = 3_600_000;
const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const evidenceSeedSourceValidator = z.object({
  relevance: z
    .object({ pathOverlap: z.array(z.string()).catch([]) })
    .nullish()
    .catch(null),
  message: z.object({
    id: z.string().trim().min(1),
    paths: z.array(z.string()).catch([]),
    expiresAt: z.string().or(z.date()).nullish().catch(null),
  }),
});

type Tracked = {
  messageId: string;
  subject: string;
  placebo: string | null;
  arm: SessionMeshEvidenceArm;
  deliveredAt: number;
  deliveredTurn: number;
  claimExpiresAt: number | null;
  intentBeforeDelivery: boolean;
  subjectSeenBefore: boolean;
  placeboSeenBefore: boolean;
  historyComplete: boolean;
  subjectSeenAfter: boolean;
  placeboSeenAfter: boolean;
  editedDuringClaim: boolean;
  editedAfterClaim: boolean;
  inFlightEdit: string | null;
  completionObservable: boolean;
  convergenceTrips: number | null;
};

type AgentState = {
  history: Set<string>;
  historyComplete: boolean;
  turn: number;
  lastToolUseId: string | null;
  tracked: Tracked[];
  updatedAt: number;
};

export class SessionMeshEvidenceObserver {
  private readonly now: () => number;
  private readonly agents = new Map<string, AgentState>();

  constructor(options: { now: () => number }) {
    this.now = options.now;
  }

  observeTool(input: {
    agentKey: string;
    toolName: string;
    files: readonly string[];
    text: string;
    toolUseId?: string;
    completed?: boolean;
    workspaceRoot?: string;
  }): void {
    const state = this.state(input.agentKey);
    const sameCall =
      input.toolUseId !== undefined && input.toolUseId === state.lastToolUseId;
    if (!sameCall) {
      state.turn += 1;
    }
    state.lastToolUseId = input.toolUseId ?? null;
    const tokens = [
      ...input.files,
      ...extractSessionMeshSubjects(input.text, input.workspaceRoot).subjects,
    ];
    const isEdit = EDIT_TOOLS.has(input.toolName);
    for (const token of tokens) {
      this.applyToken(state, token, isEdit, input.completed);
      if (state.history.has(token)) {
        continue;
      }
      if (state.history.size < MAX_HISTORY_TOKENS) {
        state.history.add(token);
        continue;
      }
      state.historyComplete = false;
    }
  }

  recordDelivery(input: {
    agentKey: string;
    messageId: string;
    subject: string;
    placebo?: string | null;
    arm: SessionMeshEvidenceArm;
    claimExpiresAt?: number | null;
    intentBeforeDelivery: boolean;
  }): void {
    const state = this.state(input.agentKey);
    if (state.tracked.some((item) => item.messageId === input.messageId)) {
      return;
    }
    state.tracked.push({
      messageId: input.messageId,
      subject: input.subject,
      placebo: input.placebo ?? null,
      arm: input.arm,
      deliveredAt: this.now(),
      deliveredTurn: state.turn,
      claimExpiresAt: input.claimExpiresAt ?? null,
      intentBeforeDelivery: input.intentBeforeDelivery,
      subjectSeenBefore: state.history.has(input.subject),
      placeboSeenBefore: input.placebo
        ? state.history.has(input.placebo)
        : false,
      historyComplete: state.historyComplete,
      subjectSeenAfter: false,
      placeboSeenAfter: false,
      editedDuringClaim: false,
      editedAfterClaim: false,
      inFlightEdit: null,
      completionObservable: true,
      convergenceTrips: null,
    });
    state.tracked = state.tracked.slice(-MAX_TRACKED_SUBJECTS);
  }

  evidence(agentKey: string): SessionMeshDeliveryEvidence[] {
    return this.prune(agentKey).map((item) => ({
      messageId: item.messageId,
      arm: item.arm,
      subject: item.subject,
      intentBeforeDelivery: item.intentBeforeDelivery,
      editedDuringClaim: item.editedDuringClaim,
      editedAfterClaim: item.editedAfterClaim,
      subjectAdopted: adopted(
        item,
        item.subjectSeenBefore,
        item.subjectSeenAfter
      ),
      abandonedInFlight: abandoned(item),
      convergenceTrips: item.convergenceTrips,
      placeboAdopted: adopted(
        item,
        item.placeboSeenBefore,
        item.placeboSeenAfter
      ),
    }));
  }

  clear(): void {
    this.agents.clear();
  }

  private applyToken(
    state: AgentState,
    token: string,
    isEdit: boolean,
    completed: boolean | undefined
  ): void {
    for (const item of state.tracked) {
      if (state.turn <= item.deliveredTurn) {
        continue;
      }
      if (token === item.placebo) {
        item.placeboSeenAfter = true;
      }
      if (token !== item.subject) {
        continue;
      }
      item.subjectSeenAfter = true;
      if (!isEdit) {
        continue;
      }
      this.applyEdit(state, item, completed);
    }
  }

  private applyEdit(
    state: AgentState,
    item: Tracked,
    completed: boolean | undefined
  ): void {
    if (completed === false) {
      item.inFlightEdit = item.subject;
      return;
    }
    item.inFlightEdit = null;
    item.completionObservable = completed === true;
    if (item.convergenceTrips === null) {
      item.convergenceTrips = state.turn - item.deliveredTurn;
    }
    const live =
      item.claimExpiresAt === null || this.now() <= item.claimExpiresAt;
    if (live) {
      item.editedDuringClaim = true;
      return;
    }
    item.editedAfterClaim = true;
  }

  private state(agentKey: string): AgentState {
    const existing = this.agents.get(agentKey);
    if (existing) {
      existing.updatedAt = this.now();
      return existing;
    }
    const created: AgentState = {
      history: new Set<string>(),
      historyComplete: true,
      turn: 0,
      lastToolUseId: null,
      tracked: [],
      updatedAt: this.now(),
    };
    this.agents.set(agentKey, created);
    while (this.agents.size > MAX_TRACKED_AGENTS) {
      const oldest = this.agents.keys().next().value;
      if (oldest === undefined || oldest === agentKey) {
        break;
      }
      this.agents.delete(oldest);
    }
    return created;
  }

  private prune(agentKey: string): Tracked[] {
    const state = this.agents.get(agentKey);
    if (!state) {
      return [];
    }
    const cutoff = this.now() - OBSERVATION_TTL_MS;
    state.tracked = state.tracked.filter((item) => item.deliveredAt >= cutoff);
    return state.tracked;
  }
}

function adopted(
  item: Tracked,
  seenBefore: boolean,
  seenAfter: boolean
): boolean | null {
  if (seenBefore || !seenAfter) {
    return false;
  }
  return item.historyComplete ? true : null;
}

function abandoned(item: Tracked): boolean | null {
  if (item.inFlightEdit !== null) {
    return true;
  }
  return item.completionObservable ? false : null;
}

export function sessionMeshEvidenceAgentKey(
  sourceKey: string,
  agentId: string
): string {
  return `${sourceKey}:${agentId}`;
}

export function recordSessionMeshEvidence(
  observer: SessionMeshEvidenceObserver,
  input: {
    sourceKey: string;
    agentId: string;
    toolName: unknown;
    toolInput: unknown;
    files: readonly string[];
    workspaceRoot?: string;
  }
): void {
  observer.observeTool({
    agentKey: sessionMeshEvidenceAgentKey(input.sourceKey, input.agentId),
    toolName: typeof input.toolName === "string" ? input.toolName : "",
    files: input.files,
    text: sessionMeshObservedToolText(input.toolName, input.toolInput),
    workspaceRoot: input.workspaceRoot,
  });
}

export type SessionMeshEvidenceSeed = {
  subject: string;
  placebo: string | null;
  intentBeforeDelivery: boolean;
  claimExpiresAt: number | null;
};

export function sessionMeshEvidenceSeeds(
  deliveries: readonly unknown[],
  workspacePaths: readonly string[]
): Record<string, SessionMeshEvidenceSeed> {
  const seeds: Record<string, SessionMeshEvidenceSeed> = Object.create(null);
  for (const delivery of deliveries) {
    const parsed = evidenceSeedSourceValidator.safeParse(delivery);
    if (!parsed.success) {
      continue;
    }
    const { relevance, message } = parsed.data;
    const overlap = relevance?.pathOverlap ?? [];
    const named = [...new Set([...overlap, ...message.paths])];
    const subject = named[0];
    if (!subject) {
      continue;
    }
    seeds[message.id] = {
      subject,
      placebo: workspacePaths.find((path) => !named.includes(path)) ?? null,
      intentBeforeDelivery: overlap.length > 0,
      claimExpiresAt: claimWindowFrom(message.expiresAt),
    };
  }
  return seeds;
}

export function recordSessionMeshDeliveredEvidence(
  observer: SessionMeshEvidenceObserver,
  input: {
    sourceKey: string;
    agentId: string;
    messageIds: readonly string[];
    seeds: Record<string, SessionMeshEvidenceSeed> | undefined;
  }
): void {
  const agentKey = sessionMeshEvidenceAgentKey(input.sourceKey, input.agentId);
  for (const messageId of input.messageIds) {
    const seed = input.seeds?.[messageId];
    if (!seed) {
      continue;
    }
    observer.recordDelivery({
      agentKey,
      messageId,
      subject: seed.subject,
      placebo: seed.placebo,
      arm: SessionMeshEvidenceArm.Delivered,
      claimExpiresAt: seed.claimExpiresAt,
      intentBeforeDelivery: seed.intentBeforeDelivery,
    });
  }
}

function claimWindowFrom(
  value: string | Date | null | undefined
): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const at = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(at) ? at : null;
}
