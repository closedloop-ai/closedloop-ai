"use client";

import { getUserDisplayName } from "@repo/app/shared/lib/user-utils";
import { useOrganizationUsers } from "@repo/app/users/hooks/use-users";
import { useMemo } from "react";
import { useProjects } from "../../projects/hooks/use-projects";

export type SuggestionOption = {
  value: string;
  label: string;
  detail?: string;
};

export type SuggestionsResult = {
  options: SuggestionOption[];
  isLoading: boolean;
  isError: boolean;
};

export function useMemberSuggestions(enabled: boolean): SuggestionsResult {
  const { data, isLoading, isError } = useOrganizationUsers({ enabled });

  const options = useMemo<SuggestionOption[]>(() => {
    if (!data) {
      return [];
    }
    return data.map((user) => {
      const name = getUserDisplayName(user);
      const value = user.githubUsername ?? user.email;
      return {
        value,
        label: name,
        detail: value === name ? undefined : value,
      };
    });
  }, [data]);

  return { options, isLoading, isError };
}

export function useProjectSuggestions(enabled: boolean): SuggestionsResult {
  const { data, isLoading, isError } = useProjects(undefined, { enabled });

  const options = useMemo<SuggestionOption[]>(() => {
    if (!data) {
      return [];
    }
    return data.map((project) => {
      const value = project.slug ?? project.name;
      return {
        value,
        label: project.name,
        detail: value === project.name ? undefined : value,
      };
    });
  }, [data]);

  return { options, isLoading, isError };
}

export function filterSuggestionOptions(
  options: SuggestionOption[],
  filter: string
): SuggestionOption[] {
  const lower = filter.trim().toLowerCase();
  if (lower.length === 0) {
    return options;
  }
  return options.filter(
    (option) =>
      option.label.toLowerCase().includes(lower) ||
      option.value.toLowerCase().includes(lower) ||
      (option.detail?.toLowerCase().includes(lower) ?? false)
  );
}
