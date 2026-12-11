"use client";

import type {
  SettingsDomainGrants,
  SettingsDomainId,
} from "@repo/api/src/types/settings-domain";
import {
  NO_SETTINGS_DOMAIN_GRANTS,
  SettingsDomainStatus,
} from "@repo/api/src/types/settings-domain";
import {
  type SettingsActorCapabilities,
  SettingsActorCapabilityStatus,
} from "@repo/api/src/types/settings-panel";
import type { SettingsViewModel } from "@repo/api/src/types/settings-view-model";
import { type UseQueryOptions, useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { useApiClient } from "../../../shared/api/use-api-client";

export const settingsViewModelKeys = {
  all: ["settings"] as const,
  viewModel: () => [...settingsViewModelKeys.all, "view-model"] as const,
};

export function useSettingsViewModel(
  options?: Omit<UseQueryOptions<SettingsViewModel>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: settingsViewModelKeys.viewModel(),
    queryFn: () => apiClient.get<SettingsViewModel>("/settings/view-model"),
    ...options,
  });
}

export type SettingsDomainAccessState =
  | { status: "pending" }
  | { status: "error" }
  | { status: "settled"; grants: SettingsDomainGrants };

export function useSettingsShellCapabilities(): {
  capabilities: SettingsActorCapabilities;
  retry: () => void;
} {
  const { data, isPending, isError, refetch } = useSettingsViewModel();
  const retry = useCallback(() => {
    refetch().catch(() => undefined);
  }, [refetch]);

  if (isPending) {
    return { capabilities: PENDING_ACTOR_CAPABILITIES, retry };
  }
  if (isError || data === undefined) {
    return { capabilities: FAILED_ACTOR_CAPABILITIES, retry };
  }
  return { capabilities: data.capabilities, retry };
}

export function useSettingsDomainAccess(
  domain: SettingsDomainId
): SettingsDomainAccessState {
  const { data, isPending, isError } = useSettingsViewModel();

  if (isPending) {
    return { status: "pending" };
  }
  if (isError || data === undefined) {
    return { status: "error" };
  }

  const access = data.domains[domain];
  if (access === undefined || access.status === SettingsDomainStatus.Error) {
    return { status: "error" };
  }

  return {
    grants: access.grants ?? NO_SETTINGS_DOMAIN_GRANTS,
    status: "settled",
  };
}

const PENDING_ACTOR_CAPABILITIES: SettingsActorCapabilities = Object.freeze({
  status: SettingsActorCapabilityStatus.Pending,
});

const FAILED_ACTOR_CAPABILITIES: SettingsActorCapabilities = Object.freeze({
  status: SettingsActorCapabilityStatus.Error,
});
