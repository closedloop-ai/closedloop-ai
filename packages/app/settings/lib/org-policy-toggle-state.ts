import type {
  Organization,
  UpdateOrganizationInput,
} from "@repo/api/src/types/organization";
import { INLINE_EDIT_SAVE_ERROR_MESSAGE } from "@repo/app/shared/lib/inline-edit-save-error";
import type { Alert } from "@repo/design-system/components/ui/alert";
import type { Badge } from "@repo/design-system/components/ui/badge";
import type { ComponentProps } from "react";

type BadgeVariant = ComponentProps<typeof Badge>["variant"];

type AlertVariant = ComponentProps<typeof Alert>["variant"];

export const OrgPolicyField = {
  SearchIncludeTranscripts: "searchIncludeTranscripts",
} as const satisfies Record<
  string,
  keyof Organization & keyof UpdateOrganizationInput
>;

export type OrgPolicyField =
  (typeof OrgPolicyField)[keyof typeof OrgPolicyField];

export const OrgPolicyFieldState = {
  Enabled: "enabled",
  Disabled: "disabled",
  Unavailable: "unavailable",
} as const;

export type OrgPolicyFieldState =
  (typeof OrgPolicyFieldState)[keyof typeof OrgPolicyFieldState];

export const OrgPolicySaveOutcome = {
  Idle: "idle",
  Saving: "saving",
  Applied: "applied",
  RequestFailed: "requestFailed",
  NotConfirmed: "notConfirmed",
} as const;

export type OrgPolicySaveOutcome =
  (typeof OrgPolicySaveOutcome)[keyof typeof OrgPolicySaveOutcome];

export const ORG_POLICY_FIELD_STATE_BADGES: Record<
  OrgPolicyFieldState,
  { label: string; variant: BadgeVariant } | null
> = {
  [OrgPolicyFieldState.Enabled]: null,
  [OrgPolicyFieldState.Disabled]: null,
  [OrgPolicyFieldState.Unavailable]: {
    label: "Status unknown",
    variant: "outline",
  },
};

export type OrgPolicySaveAlert = { message: string; variant: AlertVariant };

export const ORG_POLICY_SAVE_FAILED_MESSAGE = INLINE_EDIT_SAVE_ERROR_MESSAGE;

export const ORG_POLICY_SAVE_OUTCOME_ALERTS: Record<
  OrgPolicySaveOutcome,
  OrgPolicySaveAlert | null
> = {
  [OrgPolicySaveOutcome.Idle]: null,
  [OrgPolicySaveOutcome.Saving]: null,
  [OrgPolicySaveOutcome.Applied]: null,
  [OrgPolicySaveOutcome.RequestFailed]: {
    message: ORG_POLICY_SAVE_FAILED_MESSAGE,
    variant: "error",
  },
  [OrgPolicySaveOutcome.NotConfirmed]: {
    message:
      "Couldn't confirm that change saved. The switch shows what the server reports.",
    variant: "warning",
  },
};

export const ORG_POLICY_UNAVAILABLE_EXPLANATION =
  "Can't read this setting from the server right now, so its current value and whether it's being enforced can't be confirmed from here.";

export const ORG_POLICY_ERROR_EXPLANATION =
  "Couldn't load this setting. Its current value can't be confirmed until the connection recovers — reload to try again.";

type OrgPolicyFieldsCarrier = Pick<Organization, OrgPolicyField>;

export function readOrgPolicyField(
  source: OrgPolicyFieldsCarrier | undefined,
  field: OrgPolicyField
): boolean | undefined {
  return source?.[field];
}

export function resolveOrgPolicyFieldState(
  value: boolean | undefined
): OrgPolicyFieldState {
  if (value === undefined) {
    return OrgPolicyFieldState.Unavailable;
  }
  if (value) {
    return OrgPolicyFieldState.Enabled;
  }
  return OrgPolicyFieldState.Disabled;
}

export function resolveOrgPolicySaveOutcome({
  isPending,
  isError,
  isRereading,
  requested,
  echoed,
  current,
}: {
  isPending: boolean;
  isError: boolean;
  isRereading: boolean;
  requested: boolean | undefined;
  echoed: boolean | undefined;
  current: boolean | undefined;
}): OrgPolicySaveOutcome {
  if (isPending) {
    return OrgPolicySaveOutcome.Saving;
  }
  if (isError) {
    return OrgPolicySaveOutcome.RequestFailed;
  }
  if (requested === undefined) {
    return OrgPolicySaveOutcome.Idle;
  }
  if (echoed === requested || current === requested) {
    return OrgPolicySaveOutcome.Applied;
  }
  if (isRereading) {
    return OrgPolicySaveOutcome.Saving;
  }
  return OrgPolicySaveOutcome.NotConfirmed;
}

export function buildOrgPolicyUpdateInput(
  id: string,
  field: OrgPolicyField,
  value: boolean
): UpdateOrganizationInput {
  switch (field) {
    case OrgPolicyField.SearchIncludeTranscripts:
      return { id, searchIncludeTranscripts: value };
    default: {
      const exhaustive: never = field;
      return exhaustive;
    }
  }
}

export type OrgPolicySaveState = {
  requested: boolean | undefined;
  isSaving: boolean;
  saveAlert: OrgPolicySaveAlert | null;
};
