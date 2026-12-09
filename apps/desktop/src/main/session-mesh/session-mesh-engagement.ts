import {
  extractSessionMeshSubjects,
  sessionMeshObservedToolText,
} from "./session-mesh-send-message-relevance.js";

const MAX_TRACKED_AGENTS = 500;
const MAX_TRACKED_MESSAGES = 20;
const ENGAGEMENT_TTL_MS = 3_600_000;
const WINDOWS_SEPARATOR = /\\/g;

export type SessionMeshEngagementPrompt = {
  messageId: string;
  subject: string;
  evidence: string;
};

type Tracked = {
  sourceKey: string;
  messageId: string;
  subjects: string[];
  deliveredAt: number;
  engagedWith: string | null;
  engagedSubject: string | null;
  prompted: boolean;
};

export class SessionMeshEngagement {
  private readonly now: () => number;
  private readonly tracked = new Map<string, Tracked[]>();
  private readonly askedIn = new WeakMap<
    object,
    { sourceKey: string; agentId: string; messageIds: string[] }
  >();

  constructor(options: { now: () => number }) {
    this.now = options.now;
  }

  recordDelivery(input: {
    sourceKey: string;
    agentId: string;
    messageId: string;
    summary: string;
    paths: readonly string[];
  }): void {
    const { subjects } = extractSessionMeshSubjects(input.summary);
    const all = [...new Set([...subjects, ...input.paths])];
    if (!all.length) {
      return;
    }
    const key = `${input.sourceKey}:${input.agentId}`;
    const list = this.prune(key);
    if (list.some((item) => item.messageId === input.messageId)) {
      return;
    }
    list.push({
      sourceKey: input.sourceKey,
      messageId: input.messageId,
      subjects: all,
      deliveredAt: this.now(),
      engagedWith: null,
      engagedSubject: null,
      prompted: false,
    });
    this.tracked.set(key, list.slice(-MAX_TRACKED_MESSAGES));
    if (this.tracked.size > MAX_TRACKED_AGENTS) {
      this.tracked.delete(this.tracked.keys().next().value ?? "");
    }
  }

  observe(input: {
    sourceKey: string;
    agentId: string;
    files: readonly string[];
    text: string;
    workspaceRoot?: string;
  }): SessionMeshEngagementPrompt[] {
    const key = `${input.sourceKey}:${input.agentId}`;
    const list = this.prune(key);
    const tokens = [
      ...input.files,
      ...extractSessionMeshSubjects(input.text, input.workspaceRoot).subjects,
    ].map(normalizeSeparators);
    if (!(list.length && tokens.length)) {
      return [];
    }
    const engaged: SessionMeshEngagementPrompt[] = [];
    for (const item of list) {
      if (item.engagedWith || item.sourceKey !== input.sourceKey) {
        continue;
      }
      const match = matchSubject(
        item.subjects.map(normalizeSeparators),
        tokens
      );
      if (match) {
        item.engagedWith = match.evidence;
        item.engagedSubject = match.subject;
        engaged.push({
          messageId: item.messageId,
          subject: match.subject,
          evidence: match.evidence,
        });
      }
    }
    return engaged;
  }

  pendingPrompts(
    sourceKey: string,
    agentId: string
  ): SessionMeshEngagementPrompt[] {
    const pending: SessionMeshEngagementPrompt[] = [];
    for (const item of this.prune(`${sourceKey}:${agentId}`)) {
      if (item.engagedWith && !item.prompted && item.sourceKey === sourceKey) {
        pending.push({
          messageId: item.messageId,
          subject: item.engagedSubject ?? item.subjects[0] ?? "",
          evidence: item.engagedWith,
        });
      }
    }
    return pending;
  }

  markPrompted(
    sourceKey: string,
    agentId: string,
    asked: readonly { messageId: string }[]
  ): void {
    const messageIds = asked.map((prompt) => prompt.messageId);
    for (const item of this.prune(`${sourceKey}:${agentId}`)) {
      if (item.sourceKey === sourceKey && messageIds.includes(item.messageId)) {
        item.prompted = true;
      }
    }
  }

  markPromptedFor<C extends object>(
    asked: {
      sourceKey: string;
      agentId: string;
      prompts: readonly { messageId: string }[];
    },
    context: C
  ): C {
    const { sourceKey, agentId, prompts } = asked;
    this.markPrompted(sourceKey, agentId, prompts);
    this.askedIn.set(context, {
      sourceKey,
      agentId,
      messageIds: prompts.map((prompt) => prompt.messageId),
    });
    return context;
  }

  releasePromptsOf(context: object): void {
    const asked = this.askedIn.get(context);
    this.askedIn.delete(context);
    for (const item of asked
      ? this.prune(`${asked.sourceKey}:${asked.agentId}`)
      : []) {
      if (asked?.messageIds.includes(item.messageId)) {
        item.prompted = false;
      }
    }
  }

  clear(): void {
    this.tracked.clear();
  }

  private prune(key: string): Tracked[] {
    const cutoff = this.now() - ENGAGEMENT_TTL_MS;
    const list = (this.tracked.get(key) ?? []).filter(
      (item) => item.deliveredAt >= cutoff
    );
    if (!list.length) {
      this.tracked.delete(key);
      return list;
    }
    this.tracked.set(key, list);
    while (this.tracked.size > MAX_TRACKED_AGENTS) {
      const oldest = this.tracked.keys().next().value;
      if (oldest === undefined || oldest === key) {
        break;
      }
      this.tracked.delete(oldest);
    }
    return list;
  }
}

function normalizeSeparators(value: string): string {
  return value.replace(WINDOWS_SEPARATOR, "/");
}

function matchSubject(
  subjects: readonly string[],
  tokens: readonly string[]
): { subject: string; evidence: string } | null {
  for (const subject of subjects) {
    for (const token of tokens) {
      if (
        token === subject ||
        (subject.includes("/") && token.endsWith(`/${subject}`)) ||
        (token.includes("/") && subject.endsWith(`/${token}`))
      ) {
        return { subject, evidence: token };
      }
    }
  }
  return null;
}

export function recordSessionMeshEngagement(
  engagement: SessionMeshEngagement,
  input: {
    sourceKey: string;
    agentId: string;
    toolName: unknown;
    toolInput: unknown;
    files: readonly string[];
    workspaceRoot?: string;
  },
  enqueue: (path: string, body: unknown, id: string) => void
): void {
  const engaged = engagement.observe({
    sourceKey: input.sourceKey,
    agentId: input.agentId,
    files: input.files,
    workspaceRoot: input.workspaceRoot,
    text: sessionMeshObservedToolText(input.toolName, input.toolInput),
  });
  for (const { id, body } of engagementDispositions(input.agentId, engaged)) {
    enqueue("/session-mesh/inbox/disposition", body, id);
  }
}

export function engagementDispositions(
  agentId: string,
  engaged: readonly SessionMeshEngagementPrompt[]
): Array<{
  id: string;
  body: {
    agentId: string;
    messageId: string;
    status: "acknowledged";
    reason: string;
  };
}> {
  return engaged.map((item) => ({
    id: `engaged:${agentId}:${item.messageId}`,
    body: {
      agentId,
      messageId: item.messageId,
      status: "acknowledged" as const,
      reason: `Observed work touching ${item.subject} after delivery`,
    },
  }));
}
