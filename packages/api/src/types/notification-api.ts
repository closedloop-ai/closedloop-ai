import { z } from "zod";
import { ArtifactType } from "./artifact.ts";
import type { JsonValue } from "./common.ts";
import {
  ArtifactSubscriptionLevel,
  type NotificationActorKind,
  NotificationCategory,
  NotificationDeviceKind,
  type NotificationSource,
  NotificationType,
} from "./notification.ts";

const queryBoolean = z.union([
  z.boolean(),
  z.enum(["true", "false"]).transform((value) => value === "true"),
]);
export const notificationCursorSchema = z.object({
  at: z.iso.datetime(),
  id: z.uuid(),
});
export const NotificationPreset = {
  OwnedByMe: "owned_by_me",
  DirectMentions: "direct_mentions",
} as const;
export type NotificationPreset =
  (typeof NotificationPreset)[keyof typeof NotificationPreset];
export const NOTIFICATION_FACET_MAX_VALUES = 50;
function oneOrMany<T extends z.ZodType>(item: T) {
  return z
    .union([item, z.array(item).min(1).max(NOTIFICATION_FACET_MAX_VALUES)])
    .transform((value): z.output<T>[] =>
      Array.isArray(value) ? value : [value]
    );
}
export const notificationFiltersSchema = z.strictObject({
  unread: queryBoolean.optional(),
  category: oneOrMany(z.enum(NotificationCategory)).optional(),
  type: oneOrMany(z.enum(NotificationType)).optional(),
  from: oneOrMany(z.uuid()).optional(),
  projectId: oneOrMany(z.uuid()).optional(),
  artifactType: oneOrMany(z.enum(ArtifactType)).optional(),
  bookmarked: queryBoolean.optional(),
  archived: queryBoolean.optional(),
  preset: z.enum(NotificationPreset).optional(),
});
export type NotificationFilters = z.infer<typeof notificationFiltersSchema>;
export const notificationUnreadCountQuerySchema =
  notificationFiltersSchema.pick({ type: true });
export const notificationListQuerySchema = notificationFiltersSchema.extend({
  cursor: z.string().max(256).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;
export const myArtifactsQuerySchema = z.strictObject({
  artifactType: z.enum(ArtifactType).optional(),
  projectId: z.uuid().optional(),
  status: z
    .union([
      z.string().min(1).max(255),
      z.array(z.string().min(1).max(255)).min(1).max(50),
    ])
    .transform((value) => (Array.isArray(value) ? value : [value]))
    .optional(),
  cursor: z.string().max(256).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type MyArtifactsQuery = z.infer<typeof myArtifactsQuerySchema>;
export const NotificationStateField = {
  Read: "read",
  Archived: "archived",
  Bookmarked: "bookmarked",
} as const;
export type NotificationStateField =
  (typeof NotificationStateField)[keyof typeof NotificationStateField];
export const notificationStateSchema = z.strictObject({
  field: z.enum(NotificationStateField),
  value: z.boolean(),
});
export const notificationBulkStateSchema = notificationStateSchema.extend({
  target: z.union([
    z.strictObject({ ids: z.array(z.uuid()).min(1).max(1000) }),
    z.strictObject({
      all: z.literal(true),
      filters: notificationFiltersSchema,
    }),
  ]),
});
export type NotificationBulkState = z.infer<typeof notificationBulkStateSchema>;
export const artifactSubscriptionSchema = z.strictObject({
  level: z.enum(ArtifactSubscriptionLevel),
});
export const notificationPreferenceQuerySchema = z.strictObject({
  projectId: z.uuid().optional(),
});
export const notificationPreferenceSchema =
  notificationPreferenceQuerySchema.extend({
    type: z.enum(NotificationType),
    enabled: z.boolean(),
  });
export type NotificationPreferenceInput = z.infer<
  typeof notificationPreferenceSchema
>;
export const notificationDeviceSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    id: z.uuid(),
    kind: z.literal(NotificationDeviceKind.WebPush),
    endpoint: z
      .url()
      .max(4096)
      .refine((value) => value.startsWith("https://")),
    keys: z.strictObject({
      p256dh: z.string().min(1).max(256),
      auth: z.string().min(1).max(256),
    }),
    enabled: z.boolean().default(true),
  }),
  z.strictObject({
    id: z.uuid(),
    kind: z.literal(NotificationDeviceKind.Desktop),
    token: z.string().min(1).max(4096),
    platform: z.string().min(1).max(64),
    enabled: z.boolean().default(true),
  }),
]);
export type NotificationDeviceInput = z.infer<typeof notificationDeviceSchema>;
export type NotificationProject = { id: string; name: string };
export type NotificationRowProject = NotificationProject & {
  teamId: string | null;
};
export type NotificationArtifact = {
  projectId: string | null;
  id: string;
  type: ArtifactType;
  title: string;
  slug?: string | null;
  prNumber?: number | null;
  project: NotificationProject | null;
};
type NotificationRowBase = {
  id: string;
  type: NotificationType;
  category: NotificationCategory;
  reason: NotificationType;
  source: NotificationSource;
  readAt: string | null;
  readThroughAt?: string;
  archivedAt: string | null;
  bookmarkedAt: string | null;
  createdAt: string;
  lastActivityAt: string;
};
export type NotificationRow =
  | (NotificationRowBase & {
      noLongerAccessible: false;
      artifact: NotificationArtifact | null;
      threadId: string | null;
      commentId: string | null;
      actor: {
        id: string | null;
        kind: NotificationActorKind;
        name: string | null;
      };
      payload: JsonValue | null;
      project?: NotificationRowProject;
      replyCount?: number;
      threadResolved?: boolean;
    })
  | (NotificationRowBase & {
      noLongerAccessible: true;
      artifact: null;
      threadId: null;
      commentId: null;
      actor: null;
      payload: null;
    });
export type MyArtifactRow = NotificationArtifact & {
  status: string;
  updatedAt: string;
};
export type NotificationPage<T> = { items: T[]; nextCursor: string | null };
export type MyArtifactsPage = NotificationPage<MyArtifactRow> & {
  statuses: string[];
};
export type NotificationDeviceRow = {
  id: string;
  kind: NotificationDeviceKind;
  platform: string | null;
  enabled: boolean;
  lastSeenAt: string;
  revokedAt: string | null;
};

export const ownershipChangePayloadSchema = z.object({
  previousOwnerId: z.uuid().optional(),
  created: z.literal(true).optional(),
});
export type OwnershipChangePayload = z.infer<
  typeof ownershipChangePayloadSchema
>;
