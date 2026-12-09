import type { ArtifactStatusEditSurface } from "./artifact-status-contract.js";
import type { BasicUser } from "./user.js";

export const TagColor = {
  Red: "red",
  Rose: "rose",
  Orange: "orange",
  Amber: "amber",
  Yellow: "yellow",
  Lime: "lime",
  Green: "green",
  Emerald: "emerald",
  Teal: "teal",
  Cyan: "cyan",
  Sky: "sky",
  Blue: "blue",
  Indigo: "indigo",
  Violet: "violet",
  Purple: "purple",
  Pink: "pink",
} as const;
export type TagColor = (typeof TagColor)[keyof typeof TagColor];

export const TAG_COLORS: TagColor[] = Object.values(TagColor);

export const TagEntityType = {
  Project: "PROJECT",
  Artifact: "ARTIFACT",
  Loop: "LOOP",
} as const;
export type TagEntityType = (typeof TagEntityType)[keyof typeof TagEntityType];

export type TagSummary = {
  id: string;
  name: string;
  color: TagColor;
};

export const ArtifactTagAvailability = {
  Available: "available",
  Unavailable: "unavailable",
} as const;
export type ArtifactTagAvailability =
  (typeof ArtifactTagAvailability)[keyof typeof ArtifactTagAvailability];

export type ArtifactTagPermissions = {
  canApply: boolean;
  canRemove: boolean;
};

export type Tag = {
  id: string;
  organizationId: string;
  name: string;
  color: TagColor;
  createdById: string;
  createdBy?: BasicUser;
  createdAt: Date;
  updatedAt: Date;
};

export type CreateTagInput = {
  name: string;
  color?: TagColor;
};

export type UpdateTagInput = {
  name?: string;
  color?: TagColor;
};

export type ApplyTagInput = {
  tagId: string;
  entityType: TagEntityType;
  entityId: string;
  surface?: ArtifactStatusEditSurface;
};

export type BatchApplyTagInput = {
  tagId: string;
  entityType: typeof TagEntityType.Artifact;
  entityIds: string[];
};

export const TAG_NAME_MAX_LENGTH = 40;
export const TAG_NAME_PATTERN = /^[a-zA-Z0-9 -]+$/;
export const TAG_NAME_RULE_MESSAGE =
  "Name may only contain letters, numbers, spaces, and hyphens";

export const TAG_LIST_DEFAULT_LIMIT = 25;
export const TAG_LIST_MAX_LIMIT = 100;
export const TAG_LIST_MAX_OFFSET = 10_000;

export type TagListPage = {
  items: Tag[];
  total: number;
  hasMore: boolean;
};
