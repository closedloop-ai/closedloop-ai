import { type SearchHit, searchHitRoute } from "@repo/api/src/types/search";
import {
  isOfferedSearchType,
  OFFERED_SEARCH_ENTITY_TYPES,
  type OfferedSearchEntityType,
  SearchEntityType,
} from "@repo/api/src/types/search-entity-kind";
import {
  BotIcon,
  FileTextIcon,
  FolderIcon,
  GitBranchIcon,
  GitPullRequestIcon,
  type LucideIcon,
  MessageSquareIcon,
  TerminalIcon,
} from "lucide-react";

export const SEARCH_ENTITY_TYPE_LABELS: Record<
  OfferedSearchEntityType,
  string
> = {
  [SearchEntityType.Document]: "Document",
  [SearchEntityType.Project]: "Project",
  [SearchEntityType.Comment]: "Comment",
  [SearchEntityType.PullRequest]: "Pull Request",
  [SearchEntityType.Branch]: "Branch",
  [SearchEntityType.AgentSession]: "Session",
  [SearchEntityType.AgentComponent]: "Component",
};

export const SEARCH_ENTITY_TYPE_ICONS: Record<
  OfferedSearchEntityType,
  LucideIcon
> = {
  [SearchEntityType.Document]: FileTextIcon,
  [SearchEntityType.Project]: FolderIcon,
  [SearchEntityType.Comment]: MessageSquareIcon,
  [SearchEntityType.PullRequest]: GitPullRequestIcon,
  [SearchEntityType.Branch]: GitBranchIcon,
  [SearchEntityType.AgentSession]: TerminalIcon,
  [SearchEntityType.AgentComponent]: BotIcon,
};

export const SEARCH_TYPE_CONTROL_ORDER: readonly OfferedSearchEntityType[] =
  OFFERED_SEARCH_ENTITY_TYPES;

export type SnippetSegment = {
  key: string;
  text: string;
  highlighted: boolean;
};

const SNIPPET_MATCH_OPEN = "<b>";
const SNIPPET_MATCH_CLOSE = "</b>";

export function parseSnippetSegments(snippet: string): SnippetSegment[] {
  const segments: SnippetSegment[] = [];
  let cursor = 0;

  while (cursor < snippet.length) {
    const open = snippet.indexOf(SNIPPET_MATCH_OPEN, cursor);
    if (open === -1) {
      pushSegment(segments, snippet.slice(cursor), false);
      break;
    }

    const close = snippet.indexOf(
      SNIPPET_MATCH_CLOSE,
      open + SNIPPET_MATCH_OPEN.length
    );
    if (close === -1) {
      pushSegment(segments, snippet.slice(cursor), false);
      break;
    }

    pushSegment(segments, snippet.slice(cursor, open), false);
    pushSegment(
      segments,
      snippet.slice(open + SNIPPET_MATCH_OPEN.length, close),
      true
    );
    cursor = close + SNIPPET_MATCH_CLOSE.length;
  }

  return segments;
}

export function orgScopedDeepLink(orgSlug: string, deepLink: string): string {
  return `/${orgSlug}${deepLink}`;
}

export function searchHitOrgRelativeRoute(hit: SearchHit): string | null {
  return searchHitRoute(hit);
}

function pushSegment(
  segments: SnippetSegment[],
  text: string,
  highlighted: boolean
): void {
  if (text.length > 0) {
    const offset = segments.reduce((sum, s) => sum + s.text.length, 0);
    segments.push({
      key: `${offset}:${highlighted ? "h" : "p"}`,
      text,
      highlighted,
    });
  }
}

export type OfferedSearchHit = SearchHit & {
  entityType: OfferedSearchEntityType;
};

export function isOfferedSearchHit(hit: SearchHit): hit is OfferedSearchHit {
  return isOfferedSearchType(hit.entityType);
}
