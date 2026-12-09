"use client";

import type {
  InviteMembersInput,
  InviteMembersResponse,
} from "@repo/api/src/types/onboarding";
import type {
  Organization,
  UpdateOrganizationInput,
} from "@repo/api/src/types/organization";
import {
  ORGANIZATION_MEMBERS_OFFSET_MAX,
  ORGANIZATION_MEMBERS_PAGE_LIMIT_MAX,
  type OrganizationMemberSummary,
  type OrganizationMembersPage,
  type OrganizationMembersSource,
} from "@repo/api/src/types/organization-members";
import {
  type UseQueryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { onboardingKeys } from "../../onboarding/hooks/use-onboarding";
import { useApiClient } from "../../shared/api/use-api-client";

export const organizationKeys = {
  all: ["organizations"] as const,
  lists: () => [...organizationKeys.all, "list"] as const,
  details: () => [...organizationKeys.all, "detail"] as const,
  detail: (id: string) => [...organizationKeys.details(), id] as const,
  members: () => [...organizationKeys.all, "members"] as const,
  membersSource: () => [...organizationKeys.all, "members-source"] as const,
};

export function useOrganization(
  id: string,
  options?: Omit<UseQueryOptions<Organization>, "queryKey" | "queryFn">
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: organizationKeys.detail(id),
    queryFn: () => apiClient.get<Organization>(`/organizations/${id}`),
    enabled: !!id,
    ...options,
  });
}

export function useUpdateOrganization() {
  const queryClient = useQueryClient();
  const apiClient = useApiClient();

  return useMutation({
    mutationFn: (input: UpdateOrganizationInput) => {
      const { id, ...data } = input;
      return apiClient.put<Organization>(`/organizations/${id}`, data);
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: organizationKeys.detail(variables.id),
      });
      queryClient.invalidateQueries({ queryKey: organizationKeys.lists() });
    },
  });
}

export function useInviteMembers() {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: InviteMembersInput) =>
      apiClient.post<InviteMembersResponse>(
        "/organizations/invitations",
        input
      ),

    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: onboardingKeys.all });
    },

    meta: { suppressDefaultErrorToast: true },
  });
}

export function useOrganizationMembers(
  options?: Omit<
    UseQueryOptions<OrganizationMemberSummary[]>,
    "queryKey" | "queryFn"
  >
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: organizationKeys.members(),
    queryFn: async () => {
      const members: OrganizationMemberSummary[] = [];
      let offset = 0;
      while (offset <= ORGANIZATION_MEMBERS_OFFSET_MAX) {
        const page = await apiClient.get<OrganizationMembersPage>(
          `/organizations/members?limit=${ORGANIZATION_MEMBERS_PAGE_LIMIT_MAX}&offset=${offset}`
        );
        members.push(...page.members);
        if (!page.hasMore) {
          return members;
        }
        if (page.members.length === 0) {
          break;
        }
        offset += page.members.length;
      }
      throw new Error(
        `the organization roster could not be read to the end (stopped at offset ${offset})`
      );
    },
    ...options,
  });
}

export function useOrganizationMembersSource(
  options?: Omit<
    UseQueryOptions<OrganizationMembersSource | null>,
    "queryKey" | "queryFn"
  >
) {
  const apiClient = useApiClient();

  return useQuery({
    queryKey: organizationKeys.membersSource(),
    queryFn: async () => {
      const page = await apiClient.get<OrganizationMembersPage>(
        `/organizations/members?limit=${MEMBERS_SOURCE_PAGE_LIMIT}`
      );
      return page.source ?? null;
    },
    staleTime: Number.POSITIVE_INFINITY,
    ...options,
  });
}

const MEMBERS_SOURCE_PAGE_LIMIT = 1;
