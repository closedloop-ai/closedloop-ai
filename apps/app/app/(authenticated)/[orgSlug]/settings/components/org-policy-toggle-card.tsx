"use client";

import type { Organization } from "@repo/api/src/types/organization";
import {
  useOrganization,
  useUpdateOrganization,
} from "@repo/app/organizations/hooks/use-organizations";
import {
  OrgPolicyEditableCard,
  OrgPolicyErrorState,
  OrgPolicyLoadingState,
  OrgPolicyUnavailableState,
} from "@repo/app/settings/components/org-policy-toggle-card";
import {
  buildOrgPolicyUpdateInput,
  ORG_POLICY_SAVE_OUTCOME_ALERTS,
  type OrgPolicyField,
  OrgPolicyFieldState,
  type OrgPolicySaveState,
  readOrgPolicyField,
  resolveOrgPolicyFieldState,
  resolveOrgPolicySaveOutcome,
} from "@repo/app/settings/lib/org-policy-toggle-state";
import { useCurrentUser } from "@repo/app/users/hooks/use-users";

type OrgPolicyToggleCardProperties = {
  isAdmin: boolean;
  field: OrgPolicyField;
  title: string;
  description: string;
  toggleId: string;
  toggleLabel: string;
  toggleHelpText: string;
};

type OrganizationQuery = ReturnType<typeof useOrganization>;

type UpdateOrganizationMutation = ReturnType<typeof useUpdateOrganization>;

export function OrgPolicyToggleCard({
  isAdmin,
  field,
  title,
  description,
  toggleId,
  toggleLabel,
  toggleHelpText,
}: Readonly<OrgPolicyToggleCardProperties>) {
  const currentUserQuery = useCurrentUser();
  const currentOrganizationId = currentUserQuery.data?.organizationId ?? "";
  const organizationQuery = useOrganization(currentOrganizationId, {
    enabled: Boolean(currentOrganizationId),
  });
  const updateOrganization = useUpdateOrganization();

  if (!isAdmin) {
    return null;
  }

  if (currentUserQuery.isLoading || organizationQuery.isLoading) {
    return <OrgPolicyLoadingState title={title} />;
  }

  if (currentUserQuery.error) {
    return (
      <OrgPolicyErrorState
        description={description}
        message={currentUserQuery.error.message}
        title={title}
        toggleHelpText={toggleHelpText}
      />
    );
  }

  if (organizationQuery.error) {
    return (
      <OrgPolicyErrorState
        description={description}
        message={organizationQuery.error.message}
        title={title}
        toggleHelpText={toggleHelpText}
      />
    );
  }

  if (!currentOrganizationId) {
    return (
      <OrgPolicyUnavailableState
        description={description}
        title={title}
        toggleHelpText={toggleHelpText}
      />
    );
  }

  const organization = organizationQuery.data;
  if (!organization) {
    return <OrgPolicyLoadingState title={title} />;
  }

  const state = resolveOrgPolicyFieldState(
    readOrgPolicyField(organization, field)
  );
  const saveState = computeOrgPolicySaveState({
    field,
    organization,
    organizationQuery,
    updateOrganization,
  });

  if (state === OrgPolicyFieldState.Unavailable) {
    return (
      <OrgPolicyUnavailableState
        description={description}
        saveAlert={saveState.saveAlert}
        title={title}
        toggleHelpText={toggleHelpText}
      />
    );
  }

  return (
    <OrgPolicyEditableCard
      description={description}
      onToggle={(nextChecked: boolean) =>
        updateOrganization.mutate(
          buildOrgPolicyUpdateInput(organization.id, field, nextChecked)
        )
      }
      saveState={saveState}
      state={state}
      title={title}
      toggleHelpText={toggleHelpText}
      toggleId={toggleId}
      toggleLabel={toggleLabel}
    />
  );
}

function computeOrgPolicySaveState({
  field,
  organization,
  organizationQuery,
  updateOrganization,
}: {
  field: OrgPolicyField;
  organization: Organization;
  organizationQuery: OrganizationQuery;
  updateOrganization: UpdateOrganizationMutation;
}): OrgPolicySaveState {
  const mutationOrgId = updateOrganization.variables?.id;
  const isOwnMutation =
    mutationOrgId === undefined || mutationOrgId === organization.id;
  const isPending = isOwnMutation && Boolean(updateOrganization.isPending);
  const requested = isOwnMutation
    ? readOrgPolicyField(updateOrganization.variables, field)
    : undefined;
  const echoed = isOwnMutation
    ? readOrgPolicyField(updateOrganization.data, field)
    : undefined;
  const current = readOrgPolicyField(organization, field);
  const isRereading = Boolean(organizationQuery.isFetching);
  const saveOutcome = resolveOrgPolicySaveOutcome({
    isPending,
    isError: isOwnMutation && Boolean(updateOrganization.isError),
    isRereading,
    requested,
    echoed,
    current,
  });
  const isAwaitingReread =
    requested !== undefined && current !== requested && isRereading;
  const isSaving = isPending || isAwaitingReread;

  return {
    requested,
    isSaving,
    saveAlert: ORG_POLICY_SAVE_OUTCOME_ALERTS[saveOutcome],
  };
}
