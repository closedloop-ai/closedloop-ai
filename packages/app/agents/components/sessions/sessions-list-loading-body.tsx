import type { ReactNode } from "react";
import { renderListLoadingBody } from "../../../shared/components/list-loading-body";
import type { ListLoadingCopy } from "../../../shared/lib/list-loading-copy";
import type { LoadingStallPhase } from "../../../shared/lib/loading-stall-phase";
import { SESSIONS_LIST_LOADING_LABEL } from "./sessions-list-loading-labels";

export function renderSessionsListLoading({
  hasData,
  isLoading,
  loadingLabel,
  quietLoadingBody,
  stallPhase,
}: {
  hasData: boolean;
  isLoading: boolean;
  loadingLabel: string | undefined;
  quietLoadingBody?: ReactNode;
  stallPhase: LoadingStallPhase;
}): ReactNode {
  return renderListLoadingBody({
    copy: SESSIONS_LIST_LOADING_COPY,
    hasData,
    isLoading,
    loadingLabel,
    quietLoadingBody,
    stallPhase,
  });
}

export const SESSIONS_LIST_LOADING_COPY: ListLoadingCopy = {
  loadingLabel: SESSIONS_LIST_LOADING_LABEL,
};
