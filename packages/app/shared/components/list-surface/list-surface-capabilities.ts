import type { PagedListGroupedContinuation } from "@repo/app/shared/hooks/use-paged-list-surface";
import type { PagedListSource } from "@repo/app/shared/lib/paged-list-source";
import type {
  GridTableListSurfaceLayoutOptions,
  GridTableListSurfaceMode,
  GridTableListSurfaceSlot,
} from "@repo/design-system/components/ui/grid-table-list-surface";
import type { ReactNode } from "react";
import type {
  AppendLoadingOwner,
  PagedListFallback,
  RetainedPaginationSlot,
} from "../product-grid-table-v2";

export type ListSurfaceCapabilities = {
  readonly frame?: ListSurfaceFrame;
  readonly toolbar: GridTableListSurfaceSlot;
  readonly summary?: ReactNode;
  readonly table: GridTableListSurfaceSlot;
  readonly board?: ListSurfaceBoard;
  readonly bulk?: ReactNode;
  readonly pagination?: ListSurfacePagination;
  readonly scroll?: ListSurfaceScroll;
  readonly appendContent?: ReactNode;
};

type ListSurfaceFrame = GridTableListSurfaceLayoutOptions & {
  readonly className?: string;
  readonly mode?: GridTableListSurfaceMode;
};

type ListSurfaceBoard = {
  readonly active: boolean;
  readonly content: GridTableListSurfaceSlot;
};

type ListSurfacePagination = {
  readonly footer?: ReactNode;
  readonly retained?: RetainedPaginationSlot;
  readonly paged?: PagedListSource<unknown>;
  readonly grouped?: PagedListGroupedContinuation;
  readonly fallback?: PagedListFallback;
  readonly appendLoadingOwner?: AppendLoadingOwner;
};

export type ListSurfaceScroll = {
  readonly ref?: (node: HTMLElement | null) => void;
  readonly label?: string;
  readonly testId?: string | null;
};
