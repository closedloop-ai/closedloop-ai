import { ArtifactActivityAction } from "@repo/api/src/types/artifact-activity";
import {
  type ActivityFeedActor,
  ActivityFeedActorKind,
  ActivityFeedItemSource,
  type ArtifactActivityFeedItem,
} from "@repo/api/src/types/artifact-activity-feed";
import type { JsonObject } from "@repo/api/src/types/common";
import { DocumentType } from "@repo/api/src/types/document";
import { SESSION_STATUS_LABELS } from "@repo/api/src/types/session-status-display";
import type { TagColor } from "@repo/api/src/types/tag";
import type { User } from "@repo/api/src/types/user";
import { DOCUMENT_TYPE_BADGE_LABELS } from "@repo/app/documents/lib/document-type-labels";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import {
  documentStatusFacet,
  sessionStatusFacet,
} from "@repo/app/shared/lib/artifact-status-adapter";
import {
  type ArtifactStatusTone,
  resolveArtifactStatusMark,
} from "@repo/app/shared/lib/artifact-status-appearance";
import {
  DOCUMENT_STATUS_LABELS,
  ISSUE_STATUS_LABELS,
} from "@repo/app/shared/lib/artifact-status-labels";
import type { ArtifactStatusFacet } from "@repo/app/shared/lib/artifact-status-view-contract";
import { PRIORITY_LABELS } from "@repo/app/shared/lib/priority-constants";
import { getUserDisplayName } from "@repo/app/shared/lib/user-utils";
import {
  ASSIGNMENT_FIELD,
  activityChangedFieldKey,
  asJsonObject,
  fieldLabel,
  formatDateValue,
  formatSnapshotValue,
  isBulkSurface,
  looksLikeId,
  lookupOwn,
  PROJECT_FIELD,
  readNonEmptyString,
  readScalarString,
  TAG_FIELD,
  unwrapSnapshotScalar,
} from "./activity-snapshot";
import {
  type ActivityArtifactKind,
  ActivityArtifactKind as ActivityArtifactKindValue,
  type ActivityDirectory,
  ActivityDirectoryStatus,
} from "./activity-types";

export const ActivityPartKind = {
  Text: "text",
  Person: "person",
  Pending: "pending",
  Status: "status",
  Priority: "priority",
  Tag: "tag",
  Value: "value",
  Rename: "rename",
  Code: "code",
} as const;
export type ActivityPartKind =
  (typeof ActivityPartKind)[keyof typeof ActivityPartKind];

export type ActivityPart =
  | { kind: typeof ActivityPartKind.Text; text: string }
  | { kind: typeof ActivityPartKind.Person; id: string; name: string }
  | { kind: typeof ActivityPartKind.Pending; id: string }
  | {
      kind: typeof ActivityPartKind.Status;
      raw: string;
      label: string;
      tone: ArtifactStatusTone;
    }
  | { kind: typeof ActivityPartKind.Priority; value: string; label: string }
  | {
      kind: typeof ActivityPartKind.Tag;
      id: string;
      name: string;
      color: TagColor;
    }
  | { kind: typeof ActivityPartKind.Value; text: string; href?: string }
  | { kind: typeof ActivityPartKind.Rename; before: string; after: string }
  | { kind: typeof ActivityPartKind.Code; text: string };

export const ActivityActorBadge = {
  Api: "api",
} as const;
export type ActivityActorBadge =
  (typeof ActivityActorBadge)[keyof typeof ActivityActorBadge];

export type ActivityActorDescription = {
  kind: ActivityFeedActor["kind"];
  user: User | null;
  name: string | null;
  pending: boolean;
};

export type ActivityDescription = {
  actor: ActivityActorDescription;
  badge?: ActivityActorBadge;
  parts: ActivityPart[];
  suffix?: string;
  timestamp: Date;
  href?: string;
};

export type ActivityRelatedArtifact = {
  key: string;
  title: string;
  href?: string;
};

export type ActivityLookups = {
  users?: ActivityDirectory<User>;
  projects?: ActivityDirectory<{ id: string; name: string }>;
  tags?: ActivityDirectory<{ id: string; name: string; color: TagColor }>;
  relatedArtifact?: (id: string) => ActivityRelatedArtifact | null;
  versionHref?: (version: number) => string | null;
  artifactKind?: ActivityArtifactKind;
  documentType?: DocumentType;
  universalStatus?: boolean;
  onUnknown?: (key: string) => void;
};

export type ActivityLinkLookups = Pick<
  ActivityLookups,
  "relatedArtifact" | "versionHref"
>;

const SUFFIX = {
  BulkUpdate: "bulk update",
  BulkMove: "bulk move",
  Automatically: "automatically",
  DesktopSync: "from desktop sync",
  NotLinkedYet: "not linked yet",
} as const;

export function describeActivityParts(
  item: ArtifactActivityFeedItem,
  lookups: ActivityLookups = {}
): ActivityDescription {
  const phrase =
    item.source === ActivityFeedItemSource.Event
      ? describeEvent(item, lookups)
      : describeProjection(item, lookups);
  const actor = resolveActivityActor(item.actor, lookups.users);
  const description: ActivityDescription = {
    actor,
    parts: phrase.parts,
    timestamp: item.createdAt,
  };
  if (item.actor.kind === ActivityFeedActorKind.Agent && actor.user !== null) {
    description.badge = ActivityActorBadge.Api;
  }
  if (phrase.suffix !== undefined) {
    description.suffix = phrase.suffix;
  }
  if (phrase.href !== undefined) {
    description.href = phrase.href;
  }
  return description;
}

export function describeActivity(
  item: ArtifactActivityFeedItem,
  lookups: ActivityLookups = {}
): string {
  const { parts, suffix } = describeActivityParts(item, lookups);
  return activityPartsToText(parts, suffix);
}

export function activityPartsToText(
  parts: readonly ActivityPart[],
  suffix?: string
): string {
  const joined = parts.map(partText).join(" ");
  return suffix ? `${joined} · ${suffix}` : joined;
}

function partText(part: ActivityPart): string {
  switch (part.kind) {
    case ActivityPartKind.Text:
    case ActivityPartKind.Value:
    case ActivityPartKind.Code:
      return part.text;
    case ActivityPartKind.Person:
    case ActivityPartKind.Tag:
      return part.name;
    case ActivityPartKind.Pending:
      return "…";
    case ActivityPartKind.Status:
    case ActivityPartKind.Priority:
      return part.label;
    case ActivityPartKind.Rename:
      return `${part.before} → ${part.after}`;
    default: {
      const unhandled: never = part;
      return unhandled;
    }
  }
}

export function resolveActivityActor(
  actor: ActivityFeedActor,
  users: ActivityDirectory<User> | undefined
): ActivityActorDescription {
  const status = users?.status ?? ActivityDirectoryStatus.Unavailable;
  const base = { kind: actor.kind, user: null, pending: false };
  if (actor.kind === ActivityFeedActorKind.System) {
    return { ...base, name: actorFallbackName(actor.kind, status) };
  }
  const externalName = readExternalName(actor);
  const fallbackName = externalName ?? actorFallbackName(actor.kind, status);
  if (actor.id === null || (externalName && !actor.id)) {
    return { ...base, name: fallbackName };
  }
  if (status === ActivityDirectoryStatus.Pending) {
    return { ...base, name: null, pending: true };
  }
  const user =
    status === ActivityDirectoryStatus.Ready ? users?.find(actor.id) : null;
  if (user) {
    return { ...base, user, name: getUserDisplayName(user) };
  }
  return { ...base, name: fallbackName };
}

function actorFallbackName(
  kind: ActivityFeedActor["kind"],
  status: ActivityDirectoryStatus
): string {
  if (kind === ActivityFeedActorKind.System) {
    return "System";
  }
  if (kind === ActivityFeedActorKind.Agent) {
    return "Agent";
  }
  return status === ActivityDirectoryStatus.Ready ? "Unknown user" : "Member";
}

type Phrase = { parts: ActivityPart[]; suffix?: string; href?: string };

function text(content: string): ActivityPart {
  return { kind: ActivityPartKind.Text, text: content };
}

function value(content: string, href?: string | null): ActivityPart {
  return href
    ? { kind: ActivityPartKind.Value, text: content, href }
    : { kind: ActivityPartKind.Value, text: content };
}

function withSuffix(parts: ActivityPart[], suffix: string | undefined): Phrase {
  return suffix === undefined ? { parts } : { parts, suffix };
}

function withHref(parts: ActivityPart[], href: string | null): Phrase {
  return href ? { parts, href } : { parts };
}

function describeEvent(
  item: ArtifactActivityFeedItem,
  lookups: ActivityLookups
): Phrase {
  switch (item.action) {
    case ArtifactActivityAction.Creation:
      return describeCreation(item, lookups);
    case ArtifactActivityAction.StatusChange:
      return describeStatusChange(item, lookups);
    case ArtifactActivityAction.Assignment:
      return describeAssignment(item, lookups);
    case ArtifactActivityAction.FieldChange:
      return describeFieldChange(item, lookups);
    case ArtifactActivityAction.MonitoredActivityRetained:
      return describeMonitoredActivity(item);
    default:
      reportUnknownOnce(lookups, `action:${String(item.action)}`);
      return { parts: [text("made a change")] };
  }
}

function describeCreation(
  item: ArtifactActivityFeedItem,
  lookups: ActivityLookups
): Phrase {
  const after = asJsonObject(item.after);
  const status = after ? readNonEmptyString(after, "status") : null;
  const parts = [text(`created this ${createdNoun(lookups)}`)];
  if (status !== null) {
    parts.push(statusPart(status, lookups));
  }
  return { parts };
}

function createdNoun(lookups: ActivityLookups): string {
  const kind = lookups.artifactKind ?? ActivityArtifactKindValue.Document;
  if (kind !== ActivityArtifactKindValue.Document) {
    return "artifact";
  }
  const label = lookups.documentType
    ? lookupOwn(DOCUMENT_TYPE_BADGE_LABELS, lookups.documentType)
    : null;
  if (label === null) {
    return "document";
  }
  return label === label.toUpperCase() ? label : label.toLowerCase();
}

function describeStatusChange(
  item: ArtifactActivityFeedItem,
  lookups: ActivityLookups
): Phrase {
  const before = readScalarString(item.before);
  const after = readScalarString(item.after);
  const suffix = statusSuffix(item, lookups);
  if ([before, after].some((v) => v !== null && looksLikeId(v))) {
    return withSuffix([text("changed the status")], suffix);
  }

  let parts: ActivityPart[];
  if (after === null) {
    parts = [text("changed the status")];
  } else if (before === null) {
    parts = [text("changed status to"), statusPart(after, lookups)];
  } else {
    parts = [
      text("changed status from"),
      statusPart(before, lookups),
      text("to"),
      statusPart(after, lookups),
    ];
  }
  return withSuffix(parts, suffix);
}

function statusSuffix(
  item: ArtifactActivityFeedItem,
  lookups: ActivityLookups
): string | undefined {
  if (isBulkSurface(item)) {
    return SUFFIX.BulkUpdate;
  }
  if (item.actor.kind !== ActivityFeedActorKind.System) {
    return;
  }
  return lookups.artifactKind === ActivityArtifactKindValue.Session
    ? undefined
    : SUFFIX.Automatically;
}

function describeAssignment(
  item: ArtifactActivityFeedItem,
  lookups: ActivityLookups
): Phrase {
  const role = activityChangedFieldKey(item) ?? ASSIGNMENT_FIELD;
  const suffix = isBulkSurface(item) ? SUFFIX.BulkUpdate : undefined;
  const generic = withSuffix(
    [
      text(
        role === ASSIGNMENT_FIELD
          ? "updated the assignment"
          : `updated the ${fieldLabel(role)}`
      ),
    ],
    suffix
  );
  const users = lookups.users;
  if (
    users === undefined ||
    users.status === ActivityDirectoryStatus.Unavailable
  ) {
    return generic;
  }
  const beforeId = readScalarString(item.before);
  const afterId = readScalarString(item.after);
  const parts = assignmentParts(
    role,
    beforeId === null ? null : personPart(beforeId, users),
    afterId === null ? null : personPart(afterId, users)
  );
  return parts === null ? generic : withSuffix(parts, suffix);
}

function assignmentParts(
  role: string,
  before: ActivityPart | null,
  after: ActivityPart | null
): ActivityPart[] | null {
  if (role === "approverId") {
    if (before !== null && after !== null) {
      return [text("changed approver from"), before, text("to"), after];
    }
    return after === null ? null : [text("set"), after, text("as approver")];
  }
  if (role === "ownerUserId") {
    if (before !== null && after !== null) {
      return [text("changed owner from"), before, text("to"), after];
    }
    return after === null ? null : [text("set owner to"), after];
  }
  if (before !== null && after !== null) {
    return [text("reassigned from"), before, text("to"), after];
  }
  if (after !== null) {
    return [text("assigned"), after];
  }
  return before === null ? null : [text("unassigned"), before];
}

function personPart(id: string, users: ActivityDirectory<User>): ActivityPart {
  if (users.status === ActivityDirectoryStatus.Pending) {
    return { kind: ActivityPartKind.Pending, id };
  }
  const user = users.find(id);
  return {
    kind: ActivityPartKind.Person,
    id,
    name: user ? getUserDisplayName(user) : UNKNOWN_USER_LABEL,
  };
}

const UNKNOWN_USER_LABEL = "Unknown user";
const UNKNOWN_PROJECT_LABEL = "Unknown project";

function describeFieldChange(
  item: ArtifactActivityFeedItem,
  lookups: ActivityLookups
): Phrase {
  const field = activityChangedFieldKey(item);
  switch (field) {
    case null:
      return { parts: [text("updated a field")] };
    case TAG_FIELD:
      return describeTagChange(item, lookups);
    case "title":
      return describeRename(item, "changed the title");
    case SESSION_NAME_FIELD:
      return describeSessionName(item, lookups);
    case "dueDate":
      return describeDueDate(item);
    case "priority":
      return describePriority(item, lookups);
    case PROJECT_FIELD:
      return describeProjectMove(item, lookups);
    default:
      reportUnknownOnce(lookups, `field:${field}`);
      return { parts: [text(`updated ${fieldLabel(field)}`)] };
  }
}

function describeTagChange(
  item: ArtifactActivityFeedItem,
  lookups: ActivityLookups
): Phrase {
  const before = readScalarString(item.before);
  const after = readScalarString(item.after);
  const suffix =
    item.before === null || isBulkSurface(item) ? SUFFIX.BulkUpdate : undefined;
  let verb: string;
  let tagId: string;
  if (after !== null && before === null) {
    verb = "added";
    tagId = after;
  } else if (before !== null && after === null) {
    verb = "removed";
    tagId = before;
  } else {
    return withSuffix([text("updated the tag")], suffix);
  }
  if (lookups.tags?.status === ActivityDirectoryStatus.Pending) {
    return withSuffix(
      [
        text(`${verb} the`),
        { kind: ActivityPartKind.Pending, id: tagId },
        text("tag"),
      ],
      suffix
    );
  }
  const tag =
    lookups.tags?.status === ActivityDirectoryStatus.Ready
      ? lookups.tags.find(tagId)
      : null;
  if (!tag) {
    return withSuffix([text(`${verb} a tag`)], suffix);
  }
  return withSuffix(
    [
      text(`${verb} the`),
      {
        kind: ActivityPartKind.Tag,
        id: tag.id,
        name: tag.name,
        color: tag.color,
      },
      text("tag"),
    ],
    suffix
  );
}

function describeRename(item: ArtifactActivityFeedItem, verb: string): Phrase {
  const before = formatSnapshotValue(item.before);
  const after = formatSnapshotValue(item.after);
  const parts: ActivityPart[] = [text(verb)];
  if (before !== null && after !== null) {
    parts.push({ kind: ActivityPartKind.Rename, before, after });
  } else if (after !== null) {
    parts.push(value(after));
  }
  return { parts };
}

const SESSION_NAME_FIELD = "name";

function describeSessionName(
  item: ArtifactActivityFeedItem,
  lookups: ActivityLookups
): Phrase {
  if (item.actor.kind === ActivityFeedActorKind.System) {
    const after = formatSnapshotValue(item.after);
    const parts = [text("named this session")];
    if (after !== null) {
      parts.push(value(after));
    }
    return { parts, suffix: SUFFIX.DesktopSync };
  }
  return describeRename(
    item,
    lookups.artifactKind === ActivityArtifactKindValue.Session
      ? "renamed this session"
      : "renamed this"
  );
}

function describeDueDate(item: ArtifactActivityFeedItem): Phrase {
  const rawBefore = unwrapSnapshotScalar(item.before);
  const rawAfter = unwrapSnapshotScalar(item.after);
  const before = formatDateValue(rawBefore);
  const after = formatDateValue(rawAfter);
  const unreadable =
    (rawBefore !== null && before === null) ||
    (rawAfter !== null && after === null);
  if (unreadable) {
    return { parts: [text("changed the due date")] };
  }
  if (before !== null && after !== null) {
    return { parts: [text(`changed due date from ${before} to ${after}`)] };
  }
  if (after !== null) {
    return { parts: [text(`set due date to ${after}`)] };
  }
  return { parts: [text("removed the due date")] };
}

function describePriority(
  item: ArtifactActivityFeedItem,
  lookups: ActivityLookups
): Phrase {
  const before = readScalarString(item.before);
  const after = readScalarString(item.after);
  const suffix = fieldSuffix(item, lookups, SUFFIX.BulkUpdate);
  if ([before, after].some((v) => v !== null && looksLikeId(v))) {
    return withSuffix([text("updated the priority")], suffix);
  }
  let parts: ActivityPart[];
  if (after === null) {
    parts = [text("cleared priority")];
  } else if (before === null) {
    parts = [text("set priority"), priorityPart(after)];
  } else {
    parts = [
      text("changed priority from"),
      priorityPart(before),
      text("to"),
      priorityPart(after),
    ];
  }
  return withSuffix(parts, suffix);
}

function describeProjectMove(
  item: ArtifactActivityFeedItem,
  lookups: ActivityLookups
): Phrase {
  const suffix = fieldSuffix(item, lookups, SUFFIX.BulkMove);
  const generic = withSuffix([text("updated the project")], suffix);
  const projects = lookups.projects;
  const afterId = readScalarString(item.after);
  if (
    projects === undefined ||
    projects.status === ActivityDirectoryStatus.Unavailable ||
    afterId === null
  ) {
    return generic;
  }
  const beforeId = readScalarString(item.before);
  const subject =
    lookups.artifactKind === ActivityArtifactKindValue.Session &&
    !isBulkSurface(item)
      ? "this session"
      : "this";
  const after = projectPart(afterId, projects);
  const parts =
    beforeId === null
      ? [text(`moved ${subject} to`), after]
      : [
          text(`moved ${subject} from`),
          projectPart(beforeId, projects),
          text("to"),
          after,
        ];
  return withSuffix(parts, suffix);
}

function projectPart(
  id: string,
  projects: ActivityDirectory<{ id: string; name: string }>
): ActivityPart {
  if (projects.status === ActivityDirectoryStatus.Pending) {
    return { kind: ActivityPartKind.Pending, id };
  }
  return value(projects.find(id)?.name ?? UNKNOWN_PROJECT_LABEL);
}

function fieldSuffix(
  item: ArtifactActivityFeedItem,
  lookups: ActivityLookups,
  bulkSuffix: string
): string | undefined {
  if (isBulkSurface(item)) {
    return bulkSuffix;
  }
  if (
    item.actor.kind === ActivityFeedActorKind.System &&
    lookups.artifactKind === ActivityArtifactKindValue.Session
  ) {
    return SUFFIX.DesktopSync;
  }
  return;
}

function describeMonitoredActivity(item: ArtifactActivityFeedItem): Phrase {
  const after = asJsonObject(item.after);
  const kind = after ? readNonEmptyString(after, "kind") : null;
  const branch = after ? readNonEmptyString(after, "branchName") : null;
  const prNumber =
    after && Object.hasOwn(after, "prNumber") ? after.prNumber : null;
  if (kind === "branch" && branch !== null) {
    return {
      parts: [
        text("recorded activity on branch"),
        { kind: ActivityPartKind.Code, text: branch },
      ],
      suffix: SUFFIX.NotLinkedYet,
    };
  }
  if (kind === "pull_request" && typeof prNumber === "number") {
    return {
      parts: [text("recorded activity on PR"), value(`#${prNumber}`)],
      suffix: SUFFIX.NotLinkedYet,
    };
  }
  return { parts: [text("recorded activity")], suffix: SUFFIX.NotLinkedYet };
}

function describeProjection(
  item: ArtifactActivityFeedItem,
  lookups: ActivityLookups
): Phrase {
  const payload = asJsonObject(item.payload);
  switch (item.source) {
    case ActivityFeedItemSource.VersionCreated:
      return describeVersion(payload, lookups);
    case ActivityFeedItemSource.Derivation:
      return describeDerivation(payload, lookups);
    default:
      reportUnknownOnce(lookups, `source:${String(item.source)}`);
      return { parts: [text("updated this artifact")] };
  }
}

function describeVersion(
  payload: JsonObject | null,
  lookups: ActivityLookups
): Phrase {
  const version = payload?.version;
  if (typeof version !== "number") {
    return { parts: [text("edited the document")] };
  }
  const href = lookups.versionHref?.(version) ?? null;
  return withHref(
    [text("edited the document ·"), value(`v${version}`, href)],
    href
  );
}

function describeDerivation(
  payload: JsonObject | null,
  lookups: ActivityLookups
): Phrase {
  const producedFrom =
    payload !== null &&
    readNonEmptyString(payload, "direction") === "produced_from";
  const relatedId = payload
    ? readNonEmptyString(payload, "relatedArtifactId")
    : null;
  const related =
    relatedId === null ? null : (lookups.relatedArtifact?.(relatedId) ?? null);
  if (related === null) {
    return {
      parts: [
        text(
          producedFrom
            ? "was derived from another artifact"
            : "produced a related artifact"
        ),
      ],
    };
  }
  const href = related.href ?? null;
  return withHref(
    [
      text(producedFrom ? "was produced from" : "produced"),
      value(`${related.key} ${related.title}`, href),
    ],
    href
  );
}

function statusPart(raw: string, lookups: ActivityLookups): ActivityPart {
  const facet =
    lookups.artifactKind === ActivityArtifactKindValue.Session
      ? sessionStatusFacet(raw)
      : documentStatusFacet(documentTypeFor(raw, lookups), raw);
  return {
    kind: ActivityPartKind.Status,
    raw,
    label: statusLabel(raw, facet, lookups),
    tone: resolveArtifactStatusMark(facet).tone,
  };
}

function statusLabel(
  raw: string,
  facet: ArtifactStatusFacet,
  lookups: ActivityLookups
): string {
  if (lookups.universalStatus) {
    return artifactStatusLabel(facet);
  }
  if (lookups.artifactKind === ActivityArtifactKindValue.Session) {
    return lookupOwn(SESSION_STATUS_LABELS, raw) ?? raw;
  }
  return (
    lookupOwn(DOCUMENT_STATUS_LABELS, raw) ??
    lookupOwn(ISSUE_STATUS_LABELS, raw) ??
    raw
  );
}

function documentTypeFor(raw: string, lookups: ActivityLookups): DocumentType {
  const owner = Object.hasOwn(ISSUE_STATUS_LABELS, raw)
    ? DocumentType.Feature
    : DocumentType.Prd;
  const host = lookups.documentType;
  if (host === undefined) {
    return owner;
  }
  const hostIsIssue = host === DocumentType.Feature;
  const ownedByHost = hostIsIssue
    ? Object.hasOwn(ISSUE_STATUS_LABELS, raw)
    : Object.hasOwn(DOCUMENT_STATUS_LABELS, raw);
  return ownedByHost ? host : owner;
}

function priorityPart(raw: string): ActivityPart {
  return {
    kind: ActivityPartKind.Priority,
    value: raw,
    label: lookupOwn(PRIORITY_LABELS, raw) ?? raw,
  };
}

const reportedKeys = new WeakMap<(key: string) => void, Set<string>>();

function reportUnknownOnce(lookups: ActivityLookups, key: string): void {
  const report = lookups.onUnknown;
  if (report === undefined) {
    return;
  }
  const seen = reportedKeys.get(report) ?? new Set<string>();
  reportedKeys.set(report, seen);
  if (seen.has(key)) {
    return;
  }
  seen.add(key);
  report(key);
}

function readExternalName({ externalName }: ActivityFeedActor): string | null {
  return typeof externalName === "string" && externalName.trim().length > 0
    ? externalName
    : null;
}
