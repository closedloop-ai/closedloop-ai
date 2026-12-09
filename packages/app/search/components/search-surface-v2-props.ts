import type {
  SearchSurfaceReadState,
  SearchSurfaceResult,
} from "../lib/search-surface-model";

export const SearchSurfaceModeKind = {
  Page: "page",
  Overlay: "overlay",
} as const;
export type SearchSurfaceModeKind =
  (typeof SearchSurfaceModeKind)[keyof typeof SearchSurfaceModeKind];

export type SearchSurfaceMode =
  | {
      readonly kind: typeof SearchSurfaceModeKind.Page;
      readonly onRunExample: (query: string) => void;
    }
  | {
      readonly kind: typeof SearchSurfaceModeKind.Overlay;
      readonly groupHeading: string;
      readonly notRunPrompt: string;
    };

export type SearchSurfaceV2Props = {
  readonly mode: SearchSurfaceMode;
  readonly query: string;
  readonly read: SearchSurfaceReadState;
  readonly results: readonly SearchSurfaceResult[];
  readonly onRetry: () => void;
  readonly onActivateResult?: (result: SearchSurfaceResult) => void;
};
