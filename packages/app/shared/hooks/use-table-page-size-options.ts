"use client";

import {
  resolveLegalTablePageSize,
  TABLE_PAGE_SIZE_OPTIONS,
  TABLE_PAGE_SIZE_OPTIONS_EXTENDED,
} from "@repo/design-system/components/ui/table-page-size-select";
import { useMemo } from "react";
import { useFeatureFlagGateOptional } from "../feature-flags/use-feature-flag-enabled";
import { TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY } from "../lib/feature-flags";

export function useTablePageSizeOptions(requestedPageSize: number): {
  options: readonly number[];
  pageSize: number;
  isExtendedLadderEnabled: boolean;
  isReady: boolean;
} {
  const { enabled: extendedLadderEnabled, isReady } =
    useFeatureFlagGateOptional(TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY);
  const options = extendedLadderEnabled
    ? TABLE_PAGE_SIZE_OPTIONS_EXTENDED
    : TABLE_PAGE_SIZE_OPTIONS;
  const pageSize = useMemo(
    () => resolveLegalTablePageSize(requestedPageSize, options),
    [requestedPageSize, options]
  );
  return {
    isExtendedLadderEnabled: extendedLadderEnabled,
    isReady,
    options,
    pageSize,
  };
}
