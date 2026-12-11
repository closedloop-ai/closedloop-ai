import type { AcceptedAgentComponentSyncSchemaVersion } from "@repo/api/src/types/agent-component-sync-schema-version";
import type {
  DesktopAgentSessionsPayload as ParsedDesktopAgentSessionsPayload,
  SyncedAgentSession as ParsedSyncedAgentSession,
  SyncedComponent as ParsedSyncedComponent,
  SyncedComponentUsage as ParsedSyncedComponentUsage,
} from "@repo/api/src/types/agent-session";
import type { AcceptedAgentSessionSyncSchemaVersion } from "@repo/api/src/types/agent-session-sync-schema-version";
import type { SyncedComponentVariant } from "@repo/api/src/types/synced-component-content";
import type { z } from "zod";
import {
  type desktopAgentComponentsPayloadSchema,
  desktopAgentSessionsPayloadObjectSchema,
  syncedAgentSessionSchema,
  syncedComponentFieldsSchema,
  syncedComponentUsageSchema,
  syncedComponentVariantSchema,
} from "./desktop-agent-sessions-schema";
import { syncedAgentSessionTokenEventObjectSchema } from "./desktop-agent-sessions-token-schema";

export const syncedComponentSyncKeysCovered: Record<
  keyof ParsedSyncedComponent,
  z.ZodTypeAny
> = { ...syncedComponentFieldsSchema.shape };

export const syncedComponentUsageSyncKeysCovered: Record<
  keyof Required<ParsedSyncedComponentUsage>,
  z.ZodTypeAny
> = { ...syncedComponentUsageSchema.shape };

type TokenEventProvenanceSyncKeys = Pick<
  NonNullable<ParsedSyncedAgentSession["tokenEvents"]>[number],
  "externalEventId" | "sourceIdentity" | "costSummary"
>;
export const tokenEventProvenanceSyncKeysCovered: Record<
  keyof TokenEventProvenanceSyncKeys,
  z.ZodTypeAny
> = {
  externalEventId:
    syncedAgentSessionTokenEventObjectSchema.shape.externalEventId,
  sourceIdentity: syncedAgentSessionTokenEventObjectSchema.shape.sourceIdentity,
  costSummary: syncedAgentSessionTokenEventObjectSchema.shape.costSummary,
};

type FrustrationSyncKeys = Pick<
  ParsedSyncedAgentSession,
  "frustrationRaw" | "frustrationScoreVersion"
>;
export const frustrationSyncKeysCovered: Record<
  keyof FrustrationSyncKeys,
  z.ZodTypeAny
> = {
  frustrationRaw: syncedAgentSessionSchema.shape.frustrationRaw,
  frustrationScoreVersion:
    syncedAgentSessionSchema.shape.frustrationScoreVersion,
};

type EndsWithErrorSyncKeys = Pick<ParsedSyncedAgentSession, "endsWithError">;
export const endsWithErrorSyncKeyCovered: Record<
  keyof EndsWithErrorSyncKeys,
  z.ZodTypeAny
> = {
  endsWithError: syncedAgentSessionSchema.shape.endsWithError,
};

type NameOverrideSyncKeys = Pick<ParsedSyncedAgentSession, "nameOverride">;
export const nameOverrideSyncKeyCovered: Record<
  keyof NameOverrideSyncKeys,
  z.ZodTypeAny
> = {
  nameOverride: syncedAgentSessionSchema.shape.nameOverride,
};

type PrioritySyncKeys = Pick<ParsedSyncedAgentSession, "priority">;
export const prioritySyncKeyCovered: Record<
  keyof PrioritySyncKeys,
  z.ZodTypeAny
> = {
  priority: syncedAgentSessionSchema.shape.priority,
};

type CreatedAtSyncKeys = Pick<ParsedSyncedAgentSession, "createdAt">;
export const createdAtSyncKeyCovered: Record<
  keyof CreatedAtSyncKeys,
  z.ZodTypeAny
> = {
  createdAt: syncedAgentSessionSchema.shape.createdAt,
};

type MetadataWithheldKeysSyncKeys = Pick<
  ParsedSyncedAgentSession,
  "metadataWithheldKeys"
>;
export const metadataWithheldKeysSyncKeyCovered: Record<
  keyof MetadataWithheldKeysSyncKeys,
  z.ZodTypeAny
> = {
  metadataWithheldKeys: syncedAgentSessionSchema.shape.metadataWithheldKeys,
};

type WantsAcceptedSessionIdsKeys = Pick<
  ParsedDesktopAgentSessionsPayload,
  "wantsAcceptedSessionIds"
>;
export const wantsAcceptedSessionIdsKeyCovered: Record<
  keyof WantsAcceptedSessionIdsKeys,
  z.ZodTypeAny
> = {
  wantsAcceptedSessionIds:
    desktopAgentSessionsPayloadObjectSchema.shape.wantsAcceptedSessionIds,
};

type DataSyncLevelKeys = Pick<
  ParsedDesktopAgentSessionsPayload,
  "dataSyncLevel"
>;
export const dataSyncLevelKeyCovered: Record<
  keyof DataSyncLevelKeys,
  z.ZodTypeAny
> = {
  dataSyncLevel: desktopAgentSessionsPayloadObjectSchema.shape.dataSyncLevel,
};

type BoundarySchemaVersion = z.infer<
  typeof desktopAgentSessionsPayloadObjectSchema
>["schemaVersion"];

export function assertAcceptedSchemaVersionsAgree(
  fromBoundary: BoundarySchemaVersion,
  fromContract: AcceptedAgentSessionSyncSchemaVersion
): [AcceptedAgentSessionSyncSchemaVersion, BoundarySchemaVersion] {
  return [fromBoundary, fromContract];
}

type ComponentBoundarySchemaVersion = z.infer<
  typeof desktopAgentComponentsPayloadSchema
>["schemaVersion"];

export function assertAcceptedComponentSchemaVersionsAgree(
  fromBoundary: ComponentBoundarySchemaVersion,
  fromContract: AcceptedAgentComponentSyncSchemaVersion
): [AcceptedAgentComponentSyncSchemaVersion, ComponentBoundarySchemaVersion] {
  return [fromBoundary, fromContract];
}

export const syncedComponentVariantSyncKeysCovered: Record<
  keyof Required<SyncedComponentVariant>,
  z.ZodTypeAny
> = { ...syncedComponentVariantSchema.shape };
