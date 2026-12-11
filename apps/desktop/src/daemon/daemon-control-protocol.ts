import path from "node:path";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { z } from "zod";
import { DaemonSignInState } from "./daemon-sign-in-status.js";

const DAEMON_CONTROL_SOCKET_NAME = "control.sock";
export const DAEMON_CONTROL_MAX_LINE_BYTES = 256 * 1024;

export function resolveDaemonControlSocketPath(dataDir: string): string {
  return path.join(dataDir, DAEMON_CONTROL_SOCKET_NAME);
}

export const DaemonControlCommand = {
  Status: "status",
  RecordConsent: "record-consent",
  Pause: "pause",
  Resume: "resume",
  ReloadSession: "reload-session",
  Shutdown: "shutdown",
} as const;
export type DaemonControlCommand =
  (typeof DaemonControlCommand)[keyof typeof DaemonControlCommand];

const dataSyncLevelSchema = z.enum(DataSyncLevel);

export const daemonControlRequestSchema = z.discriminatedUnion("command", [
  z.object({ command: z.literal(DaemonControlCommand.Status) }),
  z.object({
    command: z.literal(DaemonControlCommand.RecordConsent),
    level: dataSyncLevelSchema.optional(),
  }),
  z.object({ command: z.literal(DaemonControlCommand.Pause) }),
  z.object({ command: z.literal(DaemonControlCommand.Resume) }),
  z.object({ command: z.literal(DaemonControlCommand.ReloadSession) }),
  z.object({ command: z.literal(DaemonControlCommand.Shutdown) }),
]);
export type DaemonControlRequest = z.infer<typeof daemonControlRequestSchema>;

export const DaemonControlError = {
  InvalidRequest: "invalid_request",
  NotSignedIn: "not_signed_in",
  CommandFailed: "command_failed",
} as const;
export type DaemonControlError =
  (typeof DaemonControlError)[keyof typeof DaemonControlError];

export const DaemonCaptureState = {
  Starting: "starting",
  Ready: "ready",
  Failed: "failed",
} as const;
export type DaemonCaptureState =
  (typeof DaemonCaptureState)[keyof typeof DaemonCaptureState];

export const daemonLaneActivitySchema = z.object({
  lane: z.string(),
  outcome: z.string(),
  reason: z.string().optional(),
  at: z.iso.datetime(),
});
export type DaemonLaneActivity = z.infer<typeof daemonLaneActivitySchema>;

export const daemonStatusSchema = z.object({
  pid: z.number(),
  version: z.string(),
  startedAt: z.iso.datetime(),
  dataDir: z.string(),
  logPath: z.string(),
  signIn: z.object({
    state: z.enum(DaemonSignInState),
    account: z
      .object({
        userId: z.string(),
        organizationId: z.string(),
        email: z.string().nullable(),
        organizationName: z.string().nullable(),
      })
      .nullable(),
    restored: z.boolean().optional(),
  }),
  consent: z.object({
    sessionAnalysisAgreed: z.boolean(),
    syncConsentRecorded: z.boolean(),
    dataSyncLevel: dataSyncLevelSchema,
    grokSessionCollection: z.boolean().optional(),
  }),
  capture: z.object({
    state: z.enum(DaemonCaptureState),
    reason: z.string().optional(),
    collecting: z.boolean(),
    importPaused: z.boolean(),
    sourcesTotal: z.number(),
    sourcesProcessed: z.number(),
  }),
  cloud: z.object({
    enabled: z.boolean(),
    state: z.string(),
    computeTargetId: z.string().nullable(),
    error: z.string().optional(),
  }),
  sessionSync: z.object({
    pendingBackfillSessions: z.number(),
    pendingIncrementalSessions: z.number(),
  }),
  transcriptSync: z.object({
    constructed: z.boolean(),
    running: z.boolean(),
  }),
  lanes: z.array(daemonLaneActivitySchema),
});
export type DaemonStatus = z.infer<typeof daemonStatusSchema>;

export const daemonControlReplySchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), status: daemonStatusSchema }),
  z.object({ ok: z.literal(false), error: z.enum(DaemonControlError) }),
]);
export type DaemonControlReply = z.infer<typeof daemonControlReplySchema>;
