import {
  type LiveActivityArm,
  planLiveActivityArms,
  type TranscriptLiveActivity,
} from "./transcript-live-activity.js";
import type { TranscriptObserveDeps } from "./transcript-observe.js";
import { enqueueChangedClaudeSidecars } from "./transcript-sidecar-sweep.js";
import type {
  Scheduler,
  TimerHandle,
  TranscriptHookPayload,
  TranscriptSyncServiceOptions,
} from "./transcript-sync-options.js";
import type { TranscriptFileRef } from "./transcript-sync-types.js";
import {
  TRANSCRIPT_MAIN_FILE_KEY,
  TRANSCRIPT_SYNC_ACTIVITY_DEBOUNCE_MS,
  TranscriptSourceHarness,
  toRawTranscriptSourceHarness,
  transcriptQueueKey,
} from "./transcript-sync-types.js";

const SUBAGENT_STOP_HOOK_TYPE = "SubagentStop";

const TERMINAL_HOOK_TYPES = new Set([
  "Stop",
  "SessionEnd",
  SUBAGENT_STOP_HOOK_TYPE,
]);

export type TranscriptLiveEnqueueDeps = {
  opts: TranscriptSyncServiceOptions;
  scheduler: Scheduler;
  observe: TranscriptObserveDeps;
  tierAllowsSync: () => boolean;
  log: (message: string) => void;
  runDetached: (work: Promise<unknown>) => void;
  enqueueAndDrain: (ref: TranscriptFileRef) => Promise<void>;
  drainOnce: () => Promise<void>;
};

export class TranscriptLiveEnqueue {
  private readonly debounceTimers = new Map<string, TimerHandle>();
  private readonly deps: TranscriptLiveEnqueueDeps;

  constructor(deps: TranscriptLiveEnqueueDeps) {
    this.deps = deps;
  }

  stop(): void {
    for (const handle of this.debounceTimers.values()) {
      this.deps.scheduler.clearTimeout(handle);
    }
    this.debounceTimers.clear();
  }

  enqueueClaudeHook(payload: TranscriptHookPayload): void {
    const { opts } = this.deps;
    if (!(opts.isEnabled() && payload.sessionId && payload.transcriptPath)) {
      return;
    }
    const candidate = payload.transcriptPath;
    const sessionId = payload.sessionId;
    const trustedPath = opts.resolveTrustedTranscriptPath(candidate);
    if (trustedPath === null && !this.isPendingTranscriptPath(candidate)) {
      this.deps.log(
        `transcript hook rejected untrusted path: ${payload.hookType}`
      );
      return;
    }
    if (TERMINAL_HOOK_TYPES.has(payload.hookType)) {
      this.flushTerminalHook(payload.hookType, sessionId, trustedPath);
      return;
    }
    this.armActivityDebounce(sessionId, TranscriptSourceHarness.Claude, {
      debounceKeySuffix: TRANSCRIPT_MAIN_FILE_KEY,
      candidatePath: candidate,
      childOfSourcePath: null,
    });
  }

  private flushTerminalHook(
    hookType: string,
    sessionId: string,
    trustedPath: string | null
  ): void {
    if (trustedPath === null) {
      return;
    }
    this.clearDebounce(transcriptQueueKey(sessionId, TRANSCRIPT_MAIN_FILE_KEY));
    this.deps.runDetached(
      this.deps.enqueueAndDrain({
        externalSessionId: sessionId,
        fileKey: TRANSCRIPT_MAIN_FILE_KEY,
        sourceHarness: TranscriptSourceHarness.Claude,
        sourcePath: trustedPath,
      })
    );
    if (hookType === SUBAGENT_STOP_HOOK_TYPE) {
      this.deps.runDetached(
        enqueueChangedClaudeSidecars(this.deps, sessionId, trustedPath)
      );
    }
  }

  enqueueActivity(activity: TranscriptLiveActivity): void {
    if (
      !(
        this.deps.opts.isEnabled() &&
        activity.externalSessionId &&
        activity.sourcePath
      )
    ) {
      return;
    }
    const harness = toRawTranscriptSourceHarness(activity.harness);
    if (harness === null) {
      return;
    }
    for (const arm of planLiveActivityArms(activity)) {
      this.armActivityDebounce(activity.externalSessionId, harness, arm);
    }
  }

  private armActivityDebounce(
    externalSessionId: string,
    sourceHarness: TranscriptSourceHarness,
    arm: LiveActivityArm
  ): void {
    const key = transcriptQueueKey(externalSessionId, arm.debounceKeySuffix);
    if (this.debounceTimers.has(key)) {
      return;
    }
    const handle = this.deps.scheduler.setTimeout(() => {
      this.debounceTimers.delete(key);
      const resolved = this.deps.opts.resolveTrustedTranscriptPath(
        arm.candidatePath
      );
      if (resolved === null) {
        return;
      }
      this.deps.runDetached(
        this.enqueueArmedRef(externalSessionId, resolved, sourceHarness, arm)
      );
    }, TRANSCRIPT_SYNC_ACTIVITY_DEBOUNCE_MS);
    this.debounceTimers.set(key, handle);
  }

  private async enqueueArmedRef(
    externalSessionId: string,
    sourcePath: string,
    sourceHarness: TranscriptSourceHarness,
    arm: LiveActivityArm
  ): Promise<void> {
    let fileKey = TRANSCRIPT_MAIN_FILE_KEY;
    if (arm.childOfSourcePath !== null) {
      const resolveLiveRef = this.deps.opts.resolveLiveRef;
      if (!resolveLiveRef) {
        return;
      }
      let resolvedKey: string | null;
      try {
        resolvedKey = await resolveLiveRef(
          sourceHarness,
          arm.childOfSourcePath,
          sourcePath
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.deps.log(`transcript child ref resolve failed: ${message}`);
        return;
      }
      if (resolvedKey === null) {
        this.deps.log(
          `transcript child ref unresolved: ${arm.debounceKeySuffix}`
        );
        return;
      }
      fileKey = resolvedKey;
    }
    await this.deps.enqueueAndDrain({
      externalSessionId,
      fileKey,
      sourceHarness,
      sourcePath,
    });
  }

  private isPendingTranscriptPath(candidate: string): boolean {
    return this.deps.opts.isPendingTrustedTranscriptPath?.(candidate) ?? false;
  }

  private clearDebounce(key: string): void {
    const handle = this.debounceTimers.get(key);
    if (handle) {
      this.deps.scheduler.clearTimeout(handle);
      this.debounceTimers.delete(key);
    }
  }
}
