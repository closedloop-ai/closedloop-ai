import type { ReactNode } from "react";
import type { ListLoadingCopy } from "../lib/list-loading-copy";
import type { LoadingStallPhase } from "../lib/loading-stall-phase";
import { PagedListLoading } from "./paged-list-loading";

export function renderListLoadingBody({
  copy,
  hasData,
  isLoading,
  loadingLabel,
  quietLoadingBody,
  stallAction,
  stallPhase,
}: {
  copy: ListLoadingCopy;
  hasData: boolean;
  isLoading: boolean;
  loadingLabel: string | undefined;
  quietLoadingBody?: ReactNode;
  stallAction?: ReactNode;
  stallPhase: LoadingStallPhase;
}): ReactNode {
  const quietBody = quietLoadingBody ?? (
    <ListLoadingState label={copy.loadingLabel} />
  );
  if (isLoading && !hasData) {
    if (stallAction && stallPhase !== "none") {
      return (
        <ListLoadingState
          action={stallAction}
          label={loadingLabel ?? copy.loadingLabel}
        />
      );
    }
    return loadingLabel ? <ListLoadingState label={loadingLabel} /> : quietBody;
  }

  return loadingLabel ? <ListLoadingState label={loadingLabel} /> : null;
}

function ListLoadingState({
  action,
  label,
}: {
  action?: ReactNode;
  label: string;
}): ReactNode {
  return (
    <div className="w-full">
      <div
        aria-live="polite"
        className="flex flex-col items-center"
        data-list-loading-status=""
        role="status"
      >
        <span className="sr-only">{label}</span>
        {action}
      </div>
      <PagedListLoading navigable={false} />
    </div>
  );
}
