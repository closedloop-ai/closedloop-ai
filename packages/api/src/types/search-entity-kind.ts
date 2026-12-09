export const SearchEntityType = {
  Document: "document",
  Project: "project",
  Loop: "loop",
  Comment: "comment",
  PullRequest: "pull_request",
  Branch: "branch",
  AgentSession: "agent_session",
  AgentComponent: "agent_component",
} as const;
export type SearchEntityType =
  (typeof SearchEntityType)[keyof typeof SearchEntityType];

export const SEARCH_ENTITY_TYPE_VALUES = Object.values(SearchEntityType) as [
  SearchEntityType,
  ...SearchEntityType[],
];

export const PHASE_1_SEARCH_ENTITY_TYPES = [
  SearchEntityType.Document,
  SearchEntityType.Project,
  SearchEntityType.Loop,
  SearchEntityType.AgentSession,
  SearchEntityType.Comment,
  SearchEntityType.PullRequest,
  SearchEntityType.Branch,
  SearchEntityType.AgentComponent,
] as const;

export function isSupportedSearchType(
  value: string
): value is SearchEntityType {
  return (PHASE_1_SEARCH_ENTITY_TYPES as readonly string[]).includes(value);
}

export const PRIORITY_BEARING_ENTITY_TYPES = [
  SearchEntityType.Document,
  SearchEntityType.Project,
  SearchEntityType.Branch,
  SearchEntityType.AgentSession,
] as const;

export const STATUS_TRIGGER_OWNED = {
  [SearchEntityType.Document]: true,
  [SearchEntityType.Project]: false,
  [SearchEntityType.Loop]: false,
  [SearchEntityType.Comment]: false,
  [SearchEntityType.PullRequest]: false,
  [SearchEntityType.Branch]: false,
  [SearchEntityType.AgentSession]: false,
  [SearchEntityType.AgentComponent]: false,
} as const satisfies Record<SearchEntityType, boolean>;

export type StatusTriggerOwnedEntityType = {
  [K in SearchEntityType]: (typeof STATUS_TRIGGER_OWNED)[K] extends true
    ? K
    : never;
}[SearchEntityType];

export function isStatusTriggerOwned(
  value: SearchEntityType
): value is StatusTriggerOwnedEntityType {
  return STATUS_TRIGGER_OWNED[value];
}

export const STATUS_TRIGGER_OWNED_ENTITY_TYPES: readonly StatusTriggerOwnedEntityType[] =
  SEARCH_ENTITY_TYPE_VALUES.filter(isStatusTriggerOwned);

export const OFFERED_SEARCH_ENTITY_TYPES = [
  SearchEntityType.Document,
  SearchEntityType.Project,
  SearchEntityType.AgentSession,
  SearchEntityType.Comment,
  SearchEntityType.PullRequest,
  SearchEntityType.Branch,
  SearchEntityType.AgentComponent,
] as const satisfies readonly (typeof PHASE_1_SEARCH_ENTITY_TYPES)[number][];
export type OfferedSearchEntityType =
  (typeof OFFERED_SEARCH_ENTITY_TYPES)[number];

export function isOfferedSearchType(
  value: string
): value is OfferedSearchEntityType {
  return (OFFERED_SEARCH_ENTITY_TYPES as readonly string[]).includes(value);
}
