"use client";

import { parseDocumentVersionParam } from "@repo/api/src/types/document-version";
import { useLinkedSearchWriter } from "@repo/app/shared/hooks/use-linked-search-writer";
import { DOCUMENT_VERSION_PARAM } from "@repo/app/shared/lib/detail-route-params";
import { useNavigation } from "@repo/navigation/use-navigation";
import { usePath } from "@repo/navigation/use-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useCallback } from "react";

export type SelectVersion = (
  version: number,
  options: { isLatest: boolean }
) => boolean;

export function useDocumentVersionParam(): {
  version: number | undefined;
  selectVersion: SelectVersion;
} {
  const navigation = useNavigation();
  const pathname = usePath();
  const searchParams = useSearchParamsValue();
  const { pushSearch, readLatest } = useLinkedSearchWriter(
    pathname,
    searchParams,
    navigation.replace
  );
  const version = parseDocumentVersionParam(
    searchParams.get(DOCUMENT_VERSION_PARAM)
  );

  const selectVersion = useCallback<SelectVersion>(
    (next, { isLatest }) => {
      const params = readLatest();
      const currentSearch = params.toString();
      if (isLatest) {
        params.delete(DOCUMENT_VERSION_PARAM);
      } else {
        params.set(DOCUMENT_VERSION_PARAM, String(next));
      }
      if (params.toString() === currentSearch) {
        return false;
      }
      pushSearch(params, navigation.navigate);
      return true;
    },
    [navigation, pushSearch, readLatest]
  );

  return { version, selectVersion };
}
