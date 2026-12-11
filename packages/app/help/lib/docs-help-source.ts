import type {
  DocsHelpNavGroup,
  DocsHelpPage,
  DocsHelpSearchHit,
} from "./docs-help-payload";

export const DocsHelpBundleStatus = {
  Loading: "loading",
  Unavailable: "unavailable",
  Ready: "ready",
} as const;
export type DocsHelpBundleStatus =
  (typeof DocsHelpBundleStatus)[keyof typeof DocsHelpBundleStatus];

export type DocsHelpPageState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "found"; readonly page: DocsHelpPage }
  | { readonly kind: "missing" }
  | { readonly kind: "error" };

export type DocsHelpSource = {
  readonly bundleStatus: DocsHelpBundleStatus;
  readonly navGroups: readonly DocsHelpNavGroup[];
  readonly selectedPath: string | null;
  readonly page: DocsHelpPageState;
  readonly selectPage: (path: string, headingSlug?: string) => void;
  readonly pendingHeadingSlug: string | null;
  readonly onHeadingHandled: () => void;
  readonly searchQuery: string;
  readonly onSearchQueryChange: (query: string) => void;
  readonly searchHits: readonly DocsHelpSearchHit[];
  readonly isSearching: boolean;
  readonly searchFailed: boolean;
  readonly docsSiteUrl: string;
};
