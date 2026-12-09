"use client";

import { useLinkedSearchWriter } from "@repo/app/shared/hooks/use-linked-search-writer";
import { DEFAULT_TAB_PARAM } from "@repo/app/shared/lib/detail-route-params";
import { useNavigation } from "@repo/navigation/use-navigation";
import { usePath } from "@repo/navigation/use-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useCallback } from "react";

type UseTabParamConfig<T extends string> = {
  defaultTab: T;
  historyMode?: TabHistoryMode;
  paramName?: string;
  validTabs: readonly T[];
  tabAliases?: Readonly<Record<string, T>>;
};

type UseTabParamResult<T extends string> = {
  activeTab: T;
  setActiveTab: (tab: string) => void;
};

export function useTabParam<T extends string>(
  config: UseTabParamConfig<T>
): UseTabParamResult<T> {
  const navigation = useNavigation();
  const pathname = usePath();
  const searchParams = useSearchParamsValue();
  const { pushSearch, readLatest, replaceSearch } = useLinkedSearchWriter(
    pathname,
    searchParams,
    navigation.replace
  );

  const key = config.paramName ?? DEFAULT_TAB_PARAM;
  const raw = searchParams.get(key);
  const activeTab = resolveActiveTab(raw, config);
  const historyMode = config.historyMode ?? TabHistoryMode.Replace;

  const setActiveTab = useCallback(
    (tab: string) => {
      if (!config.validTabs.includes(tab as T)) {
        return;
      }
      const params = readLatest();
      const canonicalValue = tab === config.defaultTab ? null : tab;
      if (canonicalValue === null) {
        params.delete(key);
      } else {
        params.set(key, canonicalValue);
      }
      if (historyMode === TabHistoryMode.Push) {
        if (tab === activeTab) {
          if (raw !== canonicalValue) {
            replaceSearch(params);
          }
          return;
        }
        pushSearch(params, navigation.navigate);
        return;
      }
      replaceSearch(params);
    },
    [
      navigation,
      pushSearch,
      readLatest,
      replaceSearch,
      key,
      config.defaultTab,
      config.validTabs,
      historyMode,
      activeTab,
      raw,
    ]
  );

  return { activeTab, setActiveTab };
}

function resolveActiveTab<T extends string>(
  raw: string | null,
  config: UseTabParamConfig<T>
): T {
  if (raw === null) {
    return config.defaultTab;
  }
  if (config.validTabs.includes(raw as T)) {
    return raw as T;
  }
  const aliased = config.tabAliases?.[raw];
  if (aliased !== undefined && config.validTabs.includes(aliased)) {
    return aliased;
  }
  return config.defaultTab;
}

export const TabHistoryMode = {
  Replace: "replace",
  Push: "push",
} as const;
export type TabHistoryMode =
  (typeof TabHistoryMode)[keyof typeof TabHistoryMode];
