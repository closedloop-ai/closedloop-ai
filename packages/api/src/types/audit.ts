export const AuditActorType = {
  User: "user",
  Agent: "agent",
  System: "system",
} as const;

export type AuditActorType =
  (typeof AuditActorType)[keyof typeof AuditActorType];

export const AUDIT_ACTOR_TYPES = [
  AuditActorType.User,
  AuditActorType.Agent,
  AuditActorType.System,
] as const;

export const AUDIT_GENESIS_PREV_HASH = "0".repeat(64);

export const AuditObjectType = {
  Document: "document",
  ApiKey: "api_key",
  Project: "project",
  Artifact: "artifact",
  AgentSession: "agent_session",
} as const;

export type AuditObjectType =
  (typeof AuditObjectType)[keyof typeof AuditObjectType];

export const AuditAction = {
  DocumentStatusChanged: "document.status_changed",
  DocumentDeleted: "document.deleted",
  ApiKeyMinted: "api_key.minted",
  ApiKeyRevoked: "api_key.revoked",
  ProjectStatusChanged: "project.status_changed",
  ProjectPriorityChanged: "project.priority_changed",
  DocumentPriorityChanged: "document.priority_changed",
  ArtifactProjectChanged: "artifact.project_changed",
  ArtifactTagApplied: "artifact.tag_applied",
  ArtifactTagRemoved: "artifact.tag_removed",
  AgentSessionAssigned: "agent_session.assigned",
} as const;

export type AuditAction = (typeof AuditAction)[keyof typeof AuditAction];

export type AuditChainHead = {
  seq: string;
  hash: string;
};

export const AUDIT_EMPTY_CHAIN_HEAD: AuditChainHead = {
  seq: "0",
  hash: AUDIT_GENESIS_PREV_HASH,
};

export type AuditVerifyResult =
  | { ok: true; head: AuditChainHead }
  | { ok: false; brokenAtSeq: string; reason: string };
