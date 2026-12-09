import {
  type ArtifactLinkEndpoint,
  type ArtifactLinkWithEndpoints,
  ArtifactSubtype,
  ArtifactType,
  LinkType,
  type PullRequestDetail,
} from "@repo/api/src/types/artifact";
import { isSyncOwnedArtifactLink } from "@repo/api/src/types/artifact-link-ownership";
import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import { normalizeRepoFullName } from "@repo/api/src/types/branch-repository";
import { artifactStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import type { LucideIcon } from "lucide-react";
import { ArtifactTypeIcons, GenericArtifactIcon } from "./artifact-icons";
import type {
  LinkedArtifactTableGroup,
  LinkedArtifactTableRow,
} from "./artifact-linked-artifacts-table";

export const LinkEnd = {
  Source: "source",
  Target: "target",
} as const;
export type LinkEnd = (typeof LinkEnd)[keyof typeof LinkEnd];

/**
 * A link's relationship, read as "This [page artifact] [label] [row]" (Kerensa
 * Whitlock 2026-10-09, PLN-2175 requirement 7). The add control's choices; the
 * table no longer draws it (ISS-14863).
 */
export const LINKED_ARTIFACT_RELATIONSHIP_LABELS: Readonly<
  Record<LinkType, Readonly<Record<LinkEnd, string>>>
> = {
  [LinkType.Produces]: {
    [LinkEnd.Source]: "Produces",
    [LinkEnd.Target]: "Produced by",
  },
  [LinkType.Blocks]: {
    [LinkEnd.Source]: "Blocking",
    [LinkEnd.Target]: "Blocked by",
  },
  [LinkType.RelatesTo]: {
    [LinkEnd.Source]: "Related to",
    [LinkEnd.Target]: "Related to",
  },
};

export type GroupedArtifactType = Exclude<
  ArtifactType,
  typeof ArtifactType.StorybookStory
>;

export const LINKED_ARTIFACT_GROUP_HEADINGS: Readonly<
  Record<GroupedArtifactType, string>
> = {
  [ArtifactType.Document]: "Documents",
  [ArtifactType.Branch]: "Branches & pull requests",
  [ArtifactType.Session]: "Sessions",
  [ArtifactType.Deployment]: "Deployments",
};

export const LINKED_ARTIFACT_ISSUES_GROUP = {
  heading: "Issues",
  key: "issue",
} as const;

/**
 * A pull request the host knows of beside the resolved links. It draws under
 * the Branch group unless a linked branch already draws it as its current pull
 * request.
 */
export type LinkedArtifactExtraPullRequest = {
  number: string;

  repositoryFullName: string | null;

  title: string;
  status: string | null;
  href: string | null;
};

/**
 * The page's resolved links as grouped rows (PLN-2175 M1).
 *
 * The far endpoint is whichever end is not the page. Each far artifact draws
 * one row, however many links join it to the page and whatever their types or
 * ends (Nerys Applethwaite 2026-12-01, ISS-14863), keyed by the far artifact's id. A
 * Branch whose current pull request is known is
 * drawn as that pull request, its lifecycle in the Status column. A Document
 * (an issue included) states its own status and assignee (ISS-14863); every
 * other row leaves both blank. A far type this build does not know still
 * draws, under its own wire type. Rows keep the order the links arrived in;
 * `extraPullRequests` follow the Branch group's resolved rows. The host
 * supplies each destination and each pull request's state label, except a
 * Deployment's, which opens its preview URL.
 *
 * A row carries the id of every link it stands for, so its Unlink removes them
 * all. A row any of whose links a sync would re-create carries none and offers
 * no Unlink (Q-004 ruling, Kerensa Whitlock, 2026-10-21; ISS-12860), because removing
 * the others would leave the row drawn (Nerys Applethwaite 2026-12-02, ISS-14863).
 */
export function linkedArtifactGroups({
  extraPullRequests = [],
  extraRows = [],
  hrefFor,
  links,
  pageArtifactId,
  pullRequestStatus,
}: {
  extraPullRequests?: readonly LinkedArtifactExtraPullRequest[];
  extraRows?: readonly LinkedArtifactExtraRow[];
  hrefFor: (endpoint: ArtifactLinkEndpoint) => string | null;
  links: readonly ArtifactLinkWithEndpoints[];
  pageArtifactId: string;
  pullRequestStatus: (pullRequest: PullRequestDetail) => string | null;
}): LinkedArtifactTableGroup[] {
  const rowsByType = new Map<string, LinkedArtifactTableRow[]>();
  const add = (type: string, row: LinkedArtifactTableRow) => {
    const rows = rowsByType.get(type);
    if (rows) {
      rows.push(row);
    } else {
      rowsByType.set(type, [row]);
    }
  };
  const seen = new Map<string, LinkedArtifactTableRow>();
  const syncOwned = syncOwnedFarIds(links, pageArtifactId);
  const drawn: PullRequestDetail[] = [];
  for (const link of links) {
    const end = pageEnd(link, pageArtifactId);
    if (end === null) {
      continue;
    }
    const far = end === LinkEnd.Source ? link.target : link.source;
    if (far.type === ArtifactType.StorybookStory) {
      continue;
    }
    const key = far.id;
    const merged = seen.get(key);
    if (merged) {
      merged.linkIds = rowLinkIds(merged.linkIds, link.id, syncOwned.has(key));
      continue;
    }
    const pullRequest = currentPullRequest(far);
    if (pullRequest) {
      drawn.push(pullRequest);
    }
    const row: LinkedArtifactTableRow = {
      ...endpointIdentity(far, pullRequest, pullRequestStatus),
      href: endpointHref(far, hrefFor),
      key,
      linkIds: rowLinkIds([], link.id, syncOwned.has(key)),
    };
    seen.set(key, row);
    add(linkedArtifactGroupKey(far), row);
  }
  for (const extra of extraRows) {
    add(extra.group, extra.row);
  }
  for (const row of extraPullRequestRows(extraPullRequests, drawn)) {
    add(ArtifactType.Branch, row);
  }
  return [...rowsByType]
    .map(([type, rows]) => ({
      heading: linkedArtifactGroupHeading(type),
      key: type,
      rows,
    }))
    .sort(compareGroups);
}

/** The group an artifact of this type and subtype draws under. */
export function linkedArtifactGroupKey(
  far: Pick<ArtifactLinkEndpoint, "subtype" | "type">
): string {
  return far.type === ArtifactType.Document &&
    far.subtype === ArtifactSubtype.Feature
    ? LINKED_ARTIFACT_ISSUES_GROUP.key
    : far.type;
}

export function linkedArtifactGroupHeading(key: string): string {
  if (key === LINKED_ARTIFACT_ISSUES_GROUP.key) {
    return LINKED_ARTIFACT_ISSUES_GROUP.heading;
  }
  return isArtifactType(key) ? LINKED_ARTIFACT_GROUP_HEADINGS[key] : key;
}

function currentPullRequest(
  far: ArtifactLinkEndpoint
): PullRequestDetail | null {
  return far.type === ArtifactType.Branch
    ? (far.branch?.currentPullRequest ?? null)
    : null;
}

/** Each far artifact at least one of whose links to the page a sync re-creates. */
function syncOwnedFarIds(
  links: readonly ArtifactLinkWithEndpoints[],
  pageArtifactId: string
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const link of links) {
    const end = pageEnd(link, pageArtifactId);
    if (end !== null && isSyncOwnedArtifactLink(link)) {
      ids.add((end === LinkEnd.Source ? link.target : link.source).id);
    }
  }
  return ids;
}

/** A row's removable links with `linkId` added, or none when a sync owns any. */
function rowLinkIds(
  previous: readonly string[] | undefined,
  linkId: string,
  syncOwned: boolean
): readonly string[] {
  return syncOwned ? [] : [...(previous ?? []), linkId];
}

function pageEnd(
  link: ArtifactLinkWithEndpoints,
  pageArtifactId: string
): LinkEnd | null {
  if (link.sourceId === pageArtifactId) {
    return LinkEnd.Source;
  }
  return link.targetId === pageArtifactId ? LinkEnd.Target : null;
}

function endpointIdentity(
  far: ArtifactLinkEndpoint,
  pullRequest: PullRequestDetail | null,
  pullRequestStatus: (pullRequest: PullRequestDetail) => string | null
): Pick<
  LinkedArtifactTableRow,
  "assignee" | "icon" | "name" | "slug" | "status" | "statusView"
> {
  if (pullRequest) {
    return pullRequestIdentity(
      pullRequest.number,
      pullRequest.title || far.branch?.branchName || far.name,
      pullRequestStatus(pullRequest)
    );
  }
  return {
    icon: linkedArtifactIcon(far),
    name:
      (far.type === ArtifactType.Branch ? far.branch?.branchName : null) ||
      far.name,
    slug: far.slug,
    ...documentColumns(far),
  };
}

/**
 * A Document's (an issue's too) own status, in its vocabulary, and its
 * assignee; nothing for any other type. An API build from before ISS-7732
 * omits the assignee, which stays a blank cell rather than reading as
 * Unassigned.
 */
function documentColumns(
  far: ArtifactLinkEndpoint
): Pick<LinkedArtifactTableRow, "assignee" | "statusView"> {
  if (far.type !== ArtifactType.Document) {
    return {};
  }
  return {
    assignee: far.assignee,
    statusView: artifactStatusView(
      far.id,
      far.subtype === ArtifactSubtype.Feature
        ? ArtifactStatusVocabulary.Issue
        : ArtifactStatusVocabulary.Document,
      far.status
    ),
  };
}

export function linkedArtifactIcon(
  far: Pick<ArtifactLinkEndpoint, "subtype" | "type">
): LucideIcon {
  switch (far.type) {
    case ArtifactType.Document:
      return far.subtype === ArtifactSubtype.Feature
        ? ArtifactTypeIcons.Issue
        : ArtifactTypeIcons.Document;
    case ArtifactType.Branch:
      return ArtifactTypeIcons.Branch;
    case ArtifactType.Session:
      return ArtifactTypeIcons.Session;
    default:
      return GenericArtifactIcon;
  }
}

function compareGroups(
  a: LinkedArtifactTableGroup,
  b: LinkedArtifactTableGroup
): number {
  const rank = (key: string) =>
    Object.hasOwn(GROUP_RANK, key)
      ? GROUP_RANK[key as LinkedArtifactGroupKey]
      : UNKNOWN_GROUP_RANK;
  return rank(a.key) - rank(b.key) || a.key.localeCompare(b.key);
}

type LinkedArtifactGroupKey =
  | GroupedArtifactType
  | typeof LINKED_ARTIFACT_ISSUES_GROUP.key;

const GROUP_RANK: Readonly<Record<LinkedArtifactGroupKey, number>> = {
  [ArtifactType.Document]: 0,
  [ArtifactType.Session]: 1,
  [LINKED_ARTIFACT_ISSUES_GROUP.key]: 2,
  [ArtifactType.Branch]: 3,
  [ArtifactType.Deployment]: 4,
};
const UNKNOWN_GROUP_RANK = Object.keys(GROUP_RANK).length;

export const LINKED_ARTIFACT_GROUP_ORDER = (
  Object.keys(GROUP_RANK) as LinkedArtifactGroupKey[]
).sort((a, b) => GROUP_RANK[a] - GROUP_RANK[b]);

function isArtifactType(value: string): value is GroupedArtifactType {
  return Object.hasOwn(LINKED_ARTIFACT_GROUP_HEADINGS, value);
}

function pullRequestIdentity(
  number: number | string,
  name: string,
  status: string | null
): Pick<LinkedArtifactTableRow, "icon" | "name" | "slug" | "status"> {
  return { icon: ArtifactTypeIcons.Branch, name, slug: `#${number}`, status };
}

function extraPullRequestRows(
  extras: readonly LinkedArtifactExtraPullRequest[],
  drawn: readonly PullRequestDetail[]
): LinkedArtifactTableRow[] {
  const rows: LinkedArtifactTableRow[] = [];
  const added = new Set<string>();
  for (const extra of extras) {
    const repository = extra.repositoryFullName
      ? normalizeRepoFullName(extra.repositoryFullName)
      : "";
    const key = `pull-request:${repository}#${extra.number}`;
    if (
      added.has(key) ||
      drawn.some((current) => isSamePullRequest(current, extra))
    ) {
      continue;
    }
    added.add(key);
    rows.push({
      ...pullRequestIdentity(extra.number, extra.title, extra.status),
      href: extra.href,
      key,
      linkIds: [],
    });
  }
  return rows;
}

function isSamePullRequest(
  current: PullRequestDetail,
  extra: LinkedArtifactExtraPullRequest
): boolean {
  if (String(current.number) !== extra.number) {
    return false;
  }
  const currentUrl = current.htmlUrl ?? null;
  if (currentUrl && extra.href) {
    return (
      normalizePullRequestUrl(currentUrl) ===
      normalizePullRequestUrl(extra.href)
    );
  }
  const currentRepository = current.repositoryFullName ?? null;
  if (currentRepository && extra.repositoryFullName) {
    return (
      normalizeRepoFullName(currentRepository) ===
      normalizeRepoFullName(extra.repositoryFullName)
    );
  }
  return false;
}

function normalizePullRequestUrl(url: string): string {
  return url.trim().replace(PULL_REQUEST_URL_SUFFIX, "").toLowerCase();
}

const PULL_REQUEST_URL_SUFFIX = /\/*(?:[?#].*)?$/;

export const ABSOLUTE_HTTP_HREF = /^https?:\/\//i;

function endpointHref(
  far: ArtifactLinkEndpoint,
  hrefFor: (endpoint: ArtifactLinkEndpoint) => string | null
): string | null {
  if (far.type !== ArtifactType.Deployment) {
    return hrefFor(far);
  }
  return far.externalUrl && ABSOLUTE_HTTP_HREF.test(far.externalUrl)
    ? far.externalUrl
    : null;
}

/**
 * A row the host builds itself, with no link row behind it, drawn under
 * `group` (a {@link linkedArtifactGroupKey}) after that group's resolved rows.
 */
export type LinkedArtifactExtraRow = {
  group: string;
  row: LinkedArtifactTableRow;
};
