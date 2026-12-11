export const CompleteSurfaceState = {
  Loading: "loading",
  FilteredEmpty: "filtered-empty",
  GenuineEmpty: "genuine-empty",
  Partial: "partial",
  Unavailable: "unavailable",
  Error: "error",
  Ready: "ready",
} as const;
export type CompleteSurfaceState =
  (typeof CompleteSurfaceState)[keyof typeof CompleteSurfaceState];

export const HostBoundarySeam = {
  Transport: "transport",
  Auth: "auth",
  Routing: "routing",
  FeatureAssignment: "feature-assignment",
  LocalRuntimeCapability: "local-runtime-capability",
} as const;
export type HostBoundarySeam =
  (typeof HostBoundarySeam)[keyof typeof HostBoundarySeam];

export const SurfaceOwnedConcern = {
  Hierarchy: "hierarchy",
  Toolbar: "toolbar",
  Metrics: "metrics",
  Filters: "filters",
  Sorting: "sorting",
  Grouping: "grouping",
  Pagination: "pagination",
  ResponsivePresentation: "responsive-presentation",
  StateSelection: "state-selection",
} as const;
export type SurfaceOwnedConcern =
  (typeof SurfaceOwnedConcern)[keyof typeof SurfaceOwnedConcern];

export const COMPLETE_SURFACE_STATES: readonly CompleteSurfaceState[] =
  Object.values(CompleteSurfaceState);

export const HOST_BOUNDARY_SEAMS: readonly HostBoundarySeam[] =
  Object.values(HostBoundarySeam);

export const SURFACE_OWNED_CONCERNS: readonly SurfaceOwnedConcern[] =
  Object.values(SurfaceOwnedConcern);

export const DISTINCT_EMPTY_STATES: readonly CompleteSurfaceState[] = [
  CompleteSurfaceState.FilteredEmpty,
  CompleteSurfaceState.GenuineEmpty,
] as const;

export const NON_POPULATION_STATES: readonly CompleteSurfaceState[] = [
  CompleteSurfaceState.Loading,
  CompleteSurfaceState.Unavailable,
  CompleteSurfaceState.Error,
] as const;

export function isHostBoundarySeam(value: string): value is HostBoundarySeam {
  return KNOWN_HOST_BOUNDARY_SEAMS.has(value);
}

export function isSurfaceOwnedConcern(
  value: string
): value is SurfaceOwnedConcern {
  return KNOWN_SURFACE_OWNED_CONCERNS.has(value);
}

const KNOWN_HOST_BOUNDARY_SEAMS = new Set<string>(HOST_BOUNDARY_SEAMS);
const KNOWN_SURFACE_OWNED_CONCERNS = new Set<string>(SURFACE_OWNED_CONCERNS);
