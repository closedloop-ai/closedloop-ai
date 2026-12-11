import { z } from "zod";

export const LoopErrorCode = {
  RunnerError: "RUNNER_ERROR",
  ConfigValidationFailed: "CONFIG_VALIDATION_FAILED",
  SecretsValidationFailed: "SECRETS_VALIDATION_FAILED",
  ContextPackDownloadFailed: "CONTEXT_PACK_DOWNLOAD_FAILED",
  ContextPackInvalid: "CONTEXT_PACK_INVALID",
  ContextPackWriteFailed: "CONTEXT_PACK_WRITE_FAILED",
  GitCloneFailed: "GIT_CLONE_FAILED",
  BranchCreateFailed: "BRANCH_CREATE_FAILED",
  PreRunValidationFailed: "PRE_RUN_VALIDATION_FAILED",
  RunLoopNotFound: "RUN_LOOP_NOT_FOUND",

  ArtifactWriteFailed: "ARTIFACT_WRITE_FAILED",
  ProcessFailed: "PROCESS_FAILED",
  ProcessStopped: "PROCESS_STOPPED",
  AuthChallenge: "AUTH_CHALLENGE",
  BinaryNotFound: "BINARY_NOT_FOUND",
  ScriptNotFound: "SCRIPT_NOT_FOUND",
  SpawnFailed: "SPAWN_FAILED",

  TimedOut: "TIMED_OUT",
  Cancelled: "CANCELLED",

  RepoNotAllowed: "REPO_NOT_ALLOWED",
  RepoNotFound: "REPO_NOT_FOUND",

  LaunchFailed: "LAUNCH_FAILED",
  NoWorkProduced: "NO_WORK_PRODUCED",
  MissingRequiredArtifacts: "MISSING_REQUIRED_ARTIFACTS",
  ContextLimitExceeded: "CONTEXT_LIMIT_EXCEEDED",
  PlanStateUnavailable: "PLAN_STATE_UNAVAILABLE",
  StaleDispatch: "STALE_DISPATCH",
  RepoNotInProjectPool: "REPO_NOT_IN_PROJECT_POOL",
} as const;
export type LoopErrorCode = (typeof LoopErrorCode)[keyof typeof LoopErrorCode];

export const LoopErrorCodeSchema = z.enum(LoopErrorCode);
