import { mkdirSync } from "node:fs";
import path from "node:path";
import {
  type SessionMeshWorkspace,
  sessionMeshRosterResponseValidator,
} from "@repo/api/src/types/session-mesh";
import { readBoundedResponseText } from "../util/api-response-utils.js";
import { sessionMeshNextIntent } from "./session-mesh-artifact-trace.js";
import {
  readSessionMeshCloudJson,
  sendSessionMeshCloudRequest,
} from "./session-mesh-cloud-request.js";
import type { SessionMeshCodexWake } from "./session-mesh-codex-wake.js";
import {
  rejectUnregistrable,
  resolveCommandSession,
} from "./session-mesh-command-session.js";
import {
  executeMeshCommand,
  parseMeshCommand,
} from "./session-mesh-commands.js";
import {
  repeatsSessionMeshRosterContext,
  selectSessionMeshDeliveries,
  selectSessionMeshPeers,
} from "./session-mesh-context-selection.js";
import { sessionMeshContextText } from "./session-mesh-context-text.js";
import {
  type Ledger,
  readLedger,
  type SessionMeshDenial,
  SessionMeshSource,
  writeLedger,
} from "./session-mesh-delivery-ledger.js";
import {
  escalateSessionMeshDenial,
  isSessionMeshAssignmentClosed,
  isSessionMeshAssignmentOpen,
  isSessionMeshDenialBody,
  isSessionMeshProbeDue,
  rearmSessionMeshDenial,
  restoreSessionMeshDenial,
} from "./session-mesh-denial-policy.js";
import {
  recordSessionMeshEngagement,
  SessionMeshEngagement,
} from "./session-mesh-engagement.js";
import {
  recordSessionMeshEvidence,
  SessionMeshEvidenceObserver,
  sessionMeshEvidenceSeeds,
} from "./session-mesh-evidence-observer.js";
import { SessionMeshGrokSubagents } from "./session-mesh-grok-subagents.js";
import type { SessionMeshGrokWake } from "./session-mesh-grok-wake.js";
import {
  dropUnadmittedSessionMeshSessions,
  refuseUnadmittedSessionMeshEvent,
} from "./session-mesh-harness-gate.js";
import { runSessionMeshHeartbeat } from "./session-mesh-heartbeat.js";
import {
  finishContextWaiters,
  releaseContextWaiters,
  SessionMeshCommandRejection,
  type SessionMeshHookEvent,
  type SessionMeshHookResult,
} from "./session-mesh-hook-contract.js";
import {
  endsSessionMeshAgent,
  messageKind,
  nativeAgentId,
  nativeFiles,
  pollsSessionMeshContext,
  sessionIdFrom,
  takesSessionMeshContext,
} from "./session-mesh-hook-event-fields.js";
import { matchesSessionMeshToken } from "./session-mesh-local-auth.js";
import { SessionMeshOperationQueue } from "./session-mesh-operation-queue.js";
import {
  parseSessionMeshForbiddenCode,
  SessionMeshCloudError,
} from "./session-mesh-outbox-policy.js";
import { SessionMeshOverhead } from "./session-mesh-overhead.js";
import {
  SessionMeshRetainedPresence,
  sessionMeshEventLineage,
} from "./session-mesh-presence-state.js";
import { enqueueSessionMeshEventPublications } from "./session-mesh-publications.js";
import { SessionMeshPublishCues } from "./session-mesh-publish-cues.js";
import {
  SESSION_MESH_DISABLED,
  SessionMeshNotSentError,
  sendSessionMeshPublish,
} from "./session-mesh-publish-result.js";
import { confirmSessionMeshReceipt } from "./session-mesh-receipt-confirmation.js";
import { mintSessionMeshReceipt } from "./session-mesh-receipts.js";
import { buildSessionMeshRegistration } from "./session-mesh-registration.js";
import { SessionMeshRuntimeMarker } from "./session-mesh-runtime-marker.js";
import { SessionMeshSessionLabels } from "./session-mesh-session-label.js";
import {
  awaitSessionMeshContext,
  forgetSessionMeshReceiptContext,
  publishSessionMeshContext,
  readSessionMeshInbox,
  reportSessionMeshSkippedInboxRows,
  restoreSessionMeshSessions,
  type SessionMeshLiveSession,
  type SessionMeshReadyEntry,
  sessionMeshBetweenTurnsPresence,
  setSessionMeshLedgerSessions as setLedgerSessions,
  takeSessionMeshReadyContext,
} from "./session-mesh-session-registry.js";
import { resolveSessionMeshWorktreeBranches } from "./session-mesh-shell-worktrees.js";
import {
  isSessionMeshIdleToolEvent,
  sessionMeshObservedToolInput,
} from "./session-mesh-tool-work.js";
import { SessionMeshWake } from "./session-mesh-wake.js";
import type { ResolvedSessionMeshWorkspace } from "./session-mesh-workspace.js";

const ROSTER_FULL = "Session Mesh live roster capacity reached";
export type SessionMeshRuntimeOptions = {
  directory: string;
  localToken: string;
  getIdentity: () => {
    userId: string;
    organizationId: string;
    computeTargetId: string;
  } | null;
  getAccessToken: () => Promise<string | null>;
  getApiOrigin: () => string;
  invalidateAccessToken: (token: string) => void;
  resolveWorkspace: (
    cwd: string,
    file?: string,
    files?: string[]
  ) => Promise<ResolvedSessionMeshWorkspace>;
  fetch?: typeof fetch;
  codexWake?: SessionMeshCodexWake | null;
  grokWake?: SessionMeshGrokWake | null;
  sessionLabels?: SessionMeshSessionLabels;
  log: (message: string) => void;
  now?: () => number;
  monotonicNow?: () => number;
};

export class SessionMeshRuntime {
  private readonly options: SessionMeshRuntimeOptions;
  private readonly file: string;
  private readonly ledger: Ledger;
  private readonly marker: SessionMeshRuntimeMarker;
  private readonly overhead: SessionMeshOverhead;
  private readonly engagement: SessionMeshEngagement;
  private readonly evidence: SessionMeshEvidenceObserver;
  private readonly operationQueue: SessionMeshOperationQueue;
  private sequence: Promise<unknown> = Promise.resolve();
  private heartbeat: Promise<unknown> = Promise.resolve();
  private readonly batch = { unsupported: false };
  private timer: ReturnType<typeof setInterval> | null = null;
  private stopped = false;
  private tickQueued = false;
  private probedSource: string | null = null;
  private serverDenial: SessionMeshDenial | null = null;
  private cloudAllowedSource: string | null = null;
  private readonly readyContext = new Map<
    string,
    SessionMeshReadyEntry<SessionMeshHookResult>
  >();
  private readonly pendingEvents = new Map<string, SessionMeshHookEvent>();
  private readonly contextWaiters = new Map<
    string,
    Set<(result: SessionMeshHookResult) => void>
  >();
  private readonly deliveredLocally = new Map<string, number>();
  private readonly lastRosterContext = new Map<string, string>();
  private readonly skippedInboxRows = new Map<string, number>();
  private readonly publishCues = new SessionMeshPublishCues();
  private readonly sessions = new Map<string, SessionMeshLiveSession>();
  private readonly seen = new SessionMeshSource();
  private readonly sourceKey = () => this.seen.key(this.options.getIdentity());
  private readonly retained = new SessionMeshRetainedPresence();
  private readonly wake: SessionMeshWake;
  private readonly labels: SessionMeshSessionLabels;
  private readonly grokSubagents = new SessionMeshGrokSubagents();

  constructor(options: SessionMeshRuntimeOptions) {
    this.options = options;
    this.labels = options.sessionLabels ?? new SessionMeshSessionLabels();
    this.file = path.join(options.directory, "delivery-ledger.json");
    mkdirSync(options.directory, { recursive: true, mode: 0o700 });
    this.ledger = readLedger(this.file, options.log);
    this.operationQueue = new SessionMeshOperationQueue({
      ledger: this.ledger,
      persist: () => this.persist(),
      now: () => this.now(),
      log: (message) => this.options.log(message),
      isDisabled: (sourceKey) => this.isMeshDisabled(sourceKey),
      request: (sourceKey, endpoint, body, method) =>
        this.request(sourceKey, endpoint, body, method),
    });
    this.serverDenial = restoreSessionMeshDenial(
      this.ledger.denial,
      this.now()
    );
    this.marker = new SessionMeshRuntimeMarker(options.directory, options.log);
    this.overhead = new SessionMeshOverhead({
      now: () => this.now(),
      monotonicNow: options.monotonicNow ?? (() => performance.now()),
      log: options.log,
    });
    this.wake = new SessionMeshWake({
      now: () => this.now(),
      isEnabled: () => this.ledger.wakeDisabled !== true,
      directory: options.directory,
      codex: options.codexWake,
      grok: options.grokWake,
      log: options.log,
      ledger: this.ledger,
      persist: () => this.persist(),
    });
    this.engagement = new SessionMeshEngagement({ now: () => this.now() });
    this.evidence = new SessionMeshEvidenceObserver({ now: () => this.now() });
  }

  start(): void {
    this.stopped = false;
    const sourceKey = this.sourceKey();
    this.marker.refresh(this.isMeshDisabled(sourceKey) ? null : sourceKey);
    if (this.timer) {
      return;
    }
    this.timer = setInterval(() => {
      if (this.tickQueued) {
        return;
      }
      this.tickQueued = true;
      this.beat(() => this.tick())
        .catch((error) => this.options.log(String(error)))
        .finally(() => {
          this.tickQueued = false;
        });
    }, 5000);
    this.timer.unref();
    this.beat(() => this.tick()).catch((error) =>
      this.options.log(String(error))
    );
  }

  stop(): void {
    this.stopped = true;
    this.marker.refresh(null);
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.sessions.clear();
    this.wake.clear();
    this.labels.clear();
    this.grokSubagents.clear();
    this.readyContext.clear();
    this.skippedInboxRows.clear();
    this.pendingEvents.clear();
    this.engagement.clear();
    this.publishCues.clear();
    this.evidence.clear();
    finishContextWaiters(this.contextWaiters, {});
  }

  handle(input: SessionMeshHookEvent): Promise<SessionMeshHookResult> {
    if (!matchesSessionMeshToken(this.options.localToken, input.localToken)) {
      return Promise.reject(new Error("Unauthorized Session Mesh hook"));
    }
    const refused = refuseUnadmittedSessionMeshEvent(input);
    if (refused) {
      return refused;
    }
    const event = this.grokSubagents.normalize(input, this.sessions);
    if (!event) {
      return Promise.resolve({});
    }
    const sourceKey = this.stopped ? null : this.sourceKey();
    if (event.hookType === "MeshCommand") {
      return this.runCommand(sourceKey, event);
    }
    if (!sourceKey || this.isMeshDisabled(sourceKey)) {
      return Promise.resolve({ awaitContext: false });
    }
    const answered = this.answerHandlerRequest(sourceKey, event);
    if (answered) {
      return answered;
    }
    const sessionId = sessionIdFrom(event);
    if (!sessionId) {
      return Promise.resolve({});
    }
    const key = `${sourceKey}:${nativeAgentId(event)}`;
    if (isSessionMeshIdleToolEvent(event)) {
      return Promise.resolve(this.takeReadyContext(key, event));
    }
    const eventKey = `${key}:${event.hookType}:${String(event.data.tool_use_id ?? nativeFiles(event).join("|"))}`;
    if (this.pendingEvents.size >= 500 && !this.pendingEvents.has(eventKey)) {
      this.options.log("Session Mesh event queue capacity reached");
      return Promise.resolve({});
    }
    const pending = this.pendingEvents.has(eventKey);
    this.pendingEvents.set(eventKey, event);
    if (!pending) {
      this.serial(async () => {
        const next = this.pendingEvents.get(eventKey);
        this.pendingEvents.delete(eventKey);
        if (
          !next ||
          this.stopped ||
          sourceKey !== this.sourceKey() ||
          this.isMeshDisabled(sourceKey)
        ) {
          return;
        }
        const context = await this.overhead.measure(
          sourceKey,
          nativeAgentId(next),
          () => this.handleSerial(next)
        );
        this.flushOverhead(sourceKey);
        if (!this.stopped && sourceKey === this.sourceKey()) {
          this.publishContext(
            key,
            context.additionalContext
              ? context
              : (this.readyContext.get(key)?.result ?? { awaitContext: false })
          );
        }
      }).catch((error) => {
        this.options.log(String(error));
        if (!this.stopped && sourceKey === this.sourceKey()) {
          this.publishContext(key, { awaitContext: false }, true);
        }
      });
    }
    if (!takesSessionMeshContext(event)) {
      return Promise.resolve({});
    }
    return Promise.resolve(this.takeReadyContext(key, event));
  }

  private takeReadyContext(key: string, event: SessionMeshHookEvent) {
    const { readyContext, lastRosterContext } = this;
    return takeSessionMeshReadyContext(readyContext, lastRosterContext, {
      key,
      now: this.now(),
      wokenTurn: this.wake.isWokenTurn(key, event),
      release: (result) => this.releaseContext(result),
    });
  }

  private releaseContext(result: SessionMeshHookResult): void {
    this.engagement.releasePromptsOf(result);
    this.publishCues.releaseOf(result);
  }

  private answerHandlerRequest(
    sourceKey: string,
    event: SessionMeshHookEvent
  ): Promise<SessionMeshHookResult> | null {
    if (event.hookType === "AwaitContext") {
      return this.awaitContext(sourceKey, event);
    }
    if (event.hookType === "AwaitWake") {
      return Promise.resolve(this.wake.answer(sourceKey, event));
    }
    if (event.hookType === "ContextDelivered") {
      forgetSessionMeshReceiptContext(this.readyContext, event.data.receipt);
      this.serial(async () => {
        this.recordReceipt(sourceKey, event);
        await this.operationQueue.drain(sourceKey);
      }).catch((error) => this.options.log(String(error)));
      return Promise.resolve({});
    }
    return null;
  }

  async whenIdle(): Promise<void> {
    let sequence: Promise<unknown>;
    let heartbeat: Promise<unknown>;
    do {
      sequence = this.sequence;
      heartbeat = this.heartbeat;
      await Promise.all([sequence, heartbeat, this.wake.settled()]);
    } while (sequence !== this.sequence || heartbeat !== this.heartbeat);
  }

  private publishContext(
    key: string,
    result: SessionMeshHookResult,
    keepCached = false
  ): void {
    publishSessionMeshContext(this.readyContext, this.contextWaiters, {
      key,
      result,
      now: this.now(),
      keepCached,
      release: (replaced) => this.releaseContext(replaced),
    });
  }

  private awaitContext(
    sourceKey: string,
    event: SessionMeshHookEvent
  ): Promise<SessionMeshHookResult> {
    if (!sessionIdFrom(event)) {
      return Promise.resolve({});
    }
    return awaitSessionMeshContext(this.readyContext, this.contextWaiters, {
      key: `${sourceKey}:${nativeAgentId(event)}`,
      now: this.now(),
      isCurrent: () => !this.stopped && this.sourceKey() === sourceKey,
    });
  }

  private async runCommand(
    sourceKey: string | null,
    event: SessionMeshHookEvent
  ): Promise<SessionMeshHookResult> {
    if (this.isMeshDisabled(sourceKey)) {
      throw new SessionMeshCommandRejection(SESSION_MESH_DISABLED);
    }
    const command = parseMeshCommand(event.data);
    const local = this.wake.runCommand(command);
    if (local) {
      return local;
    }
    const session = await resolveCommandSession({
      sourceKey,
      event,
      command,
      sessions: this.sessions,
      register: (key, sessionId, cwd) =>
        this.serial(async () => {
          const agentId = `${event.harness}:${sessionId}`;
          if (!this.sessions.has(agentId)) {
            const data = { session_id: sessionId, cwd };
            await rejectUnregistrable(() =>
              this.registerSession(key, { ...event, data }, sessionId, cwd)
            );
            await this.operationQueue.drain(key, `presence:${agentId}`);
          }
        }),
      identity: this.options.getIdentity(),
      queue: this.operationQueue,
    });
    const commandResult = await executeMeshCommand(
      command,
      session.presence,
      (endpoint, body) =>
        endpoint === "/session-mesh/messages"
          ? this.publishCommand(session.sourceKey, body)
          : this.request(session.sourceKey, endpoint, body)
    );
    return { commandResult };
  }

  private publishCommand(sourceKey: string, body: unknown): Promise<unknown> {
    return sendSessionMeshPublish(body, {
      request: (publication, timeoutMs) =>
        this.request(
          sourceKey,
          "/session-mesh/messages",
          publication,
          "POST",
          false,
          timeoutMs
        ),
      isDisabled: () => this.isMeshDisabled(sourceKey),
      log: this.options.log,
    });
  }

  private recordReceipt(sourceKey: string, event: SessionMeshHookEvent): void {
    const claimed = confirmSessionMeshReceipt({
      ledger: this.ledger,
      sourceKey,
      receiptKey: event.data.receipt,
      engagement: this.engagement,
      evidence: this.evidence,
      deliveredLocally: this.deliveredLocally,
      readyContext: this.readyContext,
      now: () => this.now(),
      enqueue: (path, body, id) =>
        this.operationQueue.enqueue(sourceKey, path, body, id),
    });
    if (claimed) {
      this.persist();
    }
  }

  private serial<T>(run: () => Promise<T>): Promise<T> {
    const next = this.sequence.then(run, run);
    this.sequence = next.catch(() => undefined);
    return next;
  }

  private beat<T>(run: () => Promise<T>): Promise<T> {
    const next = this.heartbeat.then(run, run);
    this.heartbeat = next.catch(() => undefined);
    return next;
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private isMeshDisabled(sourceKey: string | null): boolean {
    if (sourceKey === null) {
      return false;
    }
    if (this.serverDenial?.sourceKey === sourceKey) {
      return true;
    }
    if (this.cloudAllowedSource === sourceKey) {
      return false;
    }
    return isSessionMeshAssignmentClosed();
  }

  private recordDenial(next: SessionMeshDenial | null): void {
    this.serverDenial = next;
    this.ledger.denial = next ?? undefined;
    this.persist();
  }

  private cacheServerDenial(sourceKey: string): void {
    const escalated = escalateSessionMeshDenial(this.serverDenial, sourceKey, {
      now: this.now(),
    });
    if (escalated.step > 0 && isSessionMeshAssignmentClosed()) {
      this.operationQueue.discardDenied(sourceKey);
    }
    if (isSessionMeshAssignmentOpen()) {
      this.options.log(
        "Session Mesh cloud denied a source its own flag assignment reports enabled"
      );
    }
    this.cloudAllowedSource = null;
    this.recordDenial(escalated);
    this.marker.refresh(null);
    this.readyContext.clear();
    this.lastRosterContext.clear();
    releaseContextWaiters(this.contextWaiters);
  }

  private flushOverhead(sourceKey: string): void {
    this.overhead.flushSafely(sourceKey, (body) =>
      this.operationQueue.enqueue(
        sourceKey,
        "/session-mesh/feedback",
        body,
        body.idempotencyKey
      )
    );
  }

  private persist(): void {
    writeLedger(this.file, this.ledger);
  }

  private async request(
    sourceKey: string,
    endpoint: string,
    body?: unknown,
    method: "POST" | "DELETE" = "POST",
    probe = false,
    timeoutMs = 1500
  ): Promise<unknown> {
    if (!probe && this.isMeshDisabled(sourceKey)) {
      throw new SessionMeshNotSentError(SESSION_MESH_DISABLED);
    }
    const token = await this.options.getAccessToken();
    if (!token || sourceKey !== this.sourceKey()) {
      throw new SessionMeshNotSentError("Session Mesh identity unavailable");
    }
    const response = await sendSessionMeshCloudRequest({
      apiOrigin: this.options.getApiOrigin(),
      endpoint,
      body,
      method,
      timeoutMs,
      token,
      onUnauthorized: this.options.invalidateAccessToken,
      fetch: this.options.fetch,
    });
    if (!response.ok) {
      const code =
        [403, 409].includes(response.status) && sourceKey === this.sourceKey()
          ? await this.readRefusalCode(sourceKey, response)
          : null;
      throw new SessionMeshCloudError(response.status, code);
    }
    return readSessionMeshCloudJson(
      response,
      () => sourceKey === this.sourceKey()
    );
  }

  private async readRefusalCode(
    sourceKey: string,
    response: Response
  ): Promise<string | null> {
    const denied = await readBoundedResponseText(response, 8192);
    if (denied.truncated || sourceKey !== this.sourceKey()) {
      return null;
    }
    if (response.status === 403 && isSessionMeshDenialBody(denied.text)) {
      this.cacheServerDenial(sourceKey);
    }
    return parseSessionMeshForbiddenCode(denied.text);
  }

  private async tick(): Promise<void> {
    if (this.stopped) {
      return;
    }
    const sourceKey = this.sourceKey();
    this.marker.refresh(this.isMeshDisabled(sourceKey) ? null : sourceKey);
    if (!sourceKey) {
      this.sessions.clear();
      this.wake.clear();
      return;
    }
    if (
      !(await this.restoreSessions(sourceKey)) ||
      ((this.probedSource !== sourceKey || this.isMeshDisabled(sourceKey)) &&
        !(await this.probeEnabled(sourceKey)))
    ) {
      return;
    }
    dropUnadmittedSessionMeshSessions(sourceKey, {
      sessions: this.sessions,
      retained: this.retained,
      operationQueue: this.operationQueue,
    });
    this.wake.beforeHeartbeat(sourceKey, this.sessions);
    await runSessionMeshHeartbeat({
      sessions: this.sessions,
      wake: (agentId, messageIds) =>
        this.wake.offer(`${sourceKey}:${agentId}`, messageIds),
      sourceKey,
      now: () => this.now(),
      log: (message) => this.options.log(message),
      isCurrent: () =>
        !this.stopped &&
        sourceKey === this.sourceKey() &&
        !this.isMeshDisabled(sourceKey),
      request: (endpoint, body) => this.request(sourceKey, endpoint, body),
      poll: (id, workspace) =>
        this.overhead.measure(sourceKey, id, () =>
          this.pollContext(sourceKey, id, workspace)
        ),
      deliver: (id, context) =>
        this.publishContext(`${sourceKey}:${id}`, context),
      batch: this.batch,
      labels: this.labels,
    });
    this.persistSessions();
    if (this.stopped || sourceKey !== this.sourceKey()) {
      return;
    }
    this.serial(async () => {
      this.flushOverhead(sourceKey);
      await this.operationQueue.drain(sourceKey);
    }).catch((error) => this.options.log(String(error)));
  }

  private async probeEnabled(sourceKey: string): Promise<boolean> {
    if (isSessionMeshAssignmentClosed()) {
      this.latchAssignmentDenial(sourceKey);
    }
    if (!isSessionMeshProbeDue(this.serverDenial, sourceKey, this.now())) {
      return false;
    }
    this.probedSource = sourceKey;
    if (this.serverDenial?.sourceKey === sourceKey) {
      this.recordDenial(
        rearmSessionMeshDenial(this.serverDenial, { now: this.now() })
      );
    }
    sessionMeshRosterResponseValidator.parse(
      await this.request(
        sourceKey,
        "/session-mesh/presence",
        undefined,
        "POST",
        true
      )
    );
    this.cloudAllowedSource = sourceKey;
    this.recordDenial(null);
    if (sourceKey !== this.sourceKey() || this.stopped) {
      return false;
    }
    this.marker.refresh(sourceKey);
    return true;
  }

  private latchAssignmentDenial(sourceKey: string): void {
    if (
      this.serverDenial?.sourceKey === sourceKey ||
      this.cloudAllowedSource === sourceKey
    ) {
      return;
    }
    this.recordDenial(
      escalateSessionMeshDenial(null, sourceKey, { now: this.now() })
    );
  }

  private async handleSerial(
    event: SessionMeshHookEvent
  ): Promise<SessionMeshHookResult> {
    const sourceKey = this.sourceKey();
    if (!sourceKey) {
      return {};
    }
    const sessionId = sessionIdFrom(event);
    const cwd = typeof event.data.cwd === "string" ? event.data.cwd : "";
    if (!(sessionId && cwd)) {
      return {};
    }
    const agentId = nativeAgentId(event);
    const files = nativeFiles(event);
    const file = files[0];
    const registered = await this.registerSession(
      sourceKey,
      event,
      sessionId,
      cwd,
      files
    );
    if (!registered) {
      return {};
    }
    const { presence, trace, workspace, root } = registered;
    const observed = {
      sourceKey,
      agentId,
      toolName: event.data.tool_name,
      toolInput: sessionMeshObservedToolInput(event),
      files,
      workspaceRoot: root ?? cwd,
    };
    recordSessionMeshEngagement(this.engagement, observed, (path, body, id) =>
      this.operationQueue.enqueue(sourceKey, path, body, id)
    );
    recordSessionMeshEvidence(this.evidence, observed);
    const kind = messageKind(event, file);
    if (kind === "claim") {
      this.publishCues.noteEdited({
        sourceKey,
        agentId,
        paths: workspace.paths,
      });
    }
    enqueueSessionMeshEventPublications(
      {
        agentId,
        event,
        file,
        kind,
        trace,
        workspace,
        retainedPaths: presence.workspace.paths,
        lineage: sessionMeshEventLineage(presence, trace),
        workspaceRoot: root ?? cwd,
      },
      (path, body, id) => this.operationQueue.enqueue(sourceKey, path, body, id)
    );
    if (endsSessionMeshAgent(event)) {
      this.retained.forget(agentId);
      this.operationQueue.enqueue(
        sourceKey,
        "/session-mesh/presence",
        { agentId },
        `unregister:${agentId}`,
        "DELETE"
      );
    }
    await this.operationQueue.drain(sourceKey);
    if (endsSessionMeshAgent(event)) {
      this.sessions.delete(agentId);
      this.persistSessions(`${sourceKey}:${agentId}`);
      return {};
    }
    if (!pollsSessionMeshContext(event)) {
      return {};
    }
    return this.pollContext(sourceKey, agentId, presence.workspace);
  }

  private async registerSession(
    sourceKey: string,
    event: SessionMeshHookEvent,
    sessionId: string,
    cwd: string,
    files: string[] = []
  ) {
    const agentId = nativeAgentId(event);
    const { branch, defaultBranch, root, ...workspace } =
      await this.options.resolveWorkspace(cwd, files[0], files);
    if (this.stopped || sourceKey !== this.sourceKey()) {
      return null;
    }
    const worktreeBranch = await resolveSessionMeshWorktreeBranches({
      event,
      cwd,
      repository: workspace.repository,
      branch,
      resolve: this.options.resolveWorkspace,
    });
    const label = await this.labels.at(event, agentId, sessionId);
    if (this.stopped || sourceKey !== this.sourceKey()) {
      return null;
    }
    const { presence, trace, ownIntent } = buildSessionMeshRegistration({
      retained: this.retained,
      event,
      sourceKey,
      agentId,
      label,
      sessionId,
      workspace,
      branch,
      defaultBranch,
      worktreeBranch,
      editing:
        messageKind(event, files[0]) === "claim" && workspace.paths.length > 0,
    });
    if (this.sessions.size >= 500 && !this.sessions.has(agentId)) {
      throw new SessionMeshCommandRejection(ROSTER_FULL);
    }
    const betweenTurns = event.hookType === "Stop";
    const listed = betweenTurns
      ? sessionMeshBetweenTurnsPresence(presence)
      : presence;
    this.sessions.set(agentId, {
      presence: listed,
      sourceKey,
      touched: this.now(),
      cwd,
      ...(betweenTurns ? { betweenTurns } : {}),
    });
    this.wake.observe(`${sourceKey}:${agentId}`, event);
    this.persistSessions();
    const intent = sessionMeshNextIntent(event, trace, ownIntent);
    this.retained.remember(agentId, { presence, sourceKey, intent });
    this.operationQueue.enqueue(
      sourceKey,
      "/session-mesh/presence",
      listed,
      `presence:${agentId}`
    );
    return { presence, trace, workspace, root };
  }

  private persistSessions(ended?: string): void {
    const ledger = this.stopped ? null : this.ledger;
    const rows =
      ledger &&
      setLedgerSessions(ledger, this.sessions, this.wake, this.labels);
    const endWrote = ledger !== null && !!ended && this.wake.end(ended);
    if (rows && !endWrote) {
      this.persist();
    }
  }

  private async restoreSessions(sourceKey: string): Promise<boolean> {
    if (this.wake.hasRestored() || this.isMeshDisabled(sourceKey)) {
      return true;
    }
    const unchanged = this.seen.mark();
    const persisted = this.ledger.sessions ?? [];
    await restoreSessionMeshSessions({
      persisted,
      sessions: this.sessions,
      sourceKey,
      now: this.now(),
      localToken: this.options.localToken,
      log: this.options.log,
      register: (event, sessionId, cwd) =>
        this.registerSession(sourceKey, event, sessionId, cwd),
    });
    if (!this.stopped && sourceKey === this.sourceKey() && unchanged()) {
      this.wake.restore(sourceKey, persisted, this.sessions);
      this.persistSessions();
    }
    return !this.stopped && sourceKey === this.sourceKey();
  }

  private async pollContext(
    sourceKey: string,
    agentId: string,
    workspace: SessionMeshWorkspace
  ): Promise<SessionMeshHookResult> {
    const { messages: deliveries, skipped } = await readSessionMeshInbox(
      (endpoint) => this.request(sourceKey, endpoint),
      agentId
    );
    const roster = await this.request(
      sourceKey,
      `/session-mesh/presence?repository=${encodeURIComponent(workspace.repository)}`
    );
    reportSessionMeshSkippedInboxRows(
      this.skippedInboxRows,
      `${sourceKey}:${agentId}`,
      skipped,
      this.options.log
    );
    const { agents, nextCursor } =
      sessionMeshRosterResponseValidator.parse(roster);
    const sessionKey = `${sourceKey}:${agentId}`;
    const peers = selectSessionMeshPeers(
      agents,
      agentId,
      this.sessions.get(agentId)?.presence.lineage.sessionId
    );
    const selectedDeliveries = selectSessionMeshDeliveries(
      deliveries,
      this.deliveredLocally,
      sessionKey,
      this.now()
    );
    const selected = selectedDeliveries.map((delivery) => delivery.message);
    const prompts = this.engagement.pendingPrompts(sourceKey, agentId);
    const cues = this.publishCues.take({ sourceKey, agentId, peers });
    const text = { agentId, peers, selected, workspace, nextCursor };
    const context = sessionMeshContextText({
      ...text,
      dispositionPrompts: prompts,
      publishCues: cues,
    });
    const cued = { sourceKey, agentId, cues };
    if (!selected.length) {
      const repeated = repeatsSessionMeshRosterContext(
        this.lastRosterContext,
        sessionKey,
        sessionMeshContextText({ ...text, dispositionPrompts: prompts })
      );
      if (repeated && !cues.length) {
        return {};
      }
      const asked = { sourceKey, agentId, prompts };
      return this.publishCues.hold(
        cued,
        this.engagement.markPromptedFor(asked, { additionalContext: context })
      );
    }
    const receiptId = mintSessionMeshReceipt(this.ledger, {
      sourceKey,
      agentId,
      selected,
      now: this.now(),
      promptedMessageIds: prompts.map((item) => item.messageId),
      evidence: sessionMeshEvidenceSeeds(selectedDeliveries, workspace.paths),
    });
    this.persist();
    return this.publishCues.hold(cued, {
      additionalContext: context,
      receipt: receiptId,
    });
  }
}
