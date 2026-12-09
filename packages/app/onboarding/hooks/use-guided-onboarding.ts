"use client";

import type { OnboardingStatus } from "@repo/api/src/types/onboarding";
import type { OnboardingEventInput } from "@repo/api/src/types/onboarding-events";
import type {
  GuidedOnboardingSnapshot,
  GuidedOnboardingTransitionRequest,
} from "@repo/api/src/types/onboarding-guided";
import {
  GUIDED_ONBOARDING_SNAPSHOT_PATH,
  GUIDED_ONBOARDING_TRANSITION_PATH,
  guidedOnboardingSnapshotSchema,
} from "@repo/api/src/types/onboarding-guided";
import {
  restoreOnboardingState,
  serializeOnboardingState,
} from "@repo/api/src/types/onboarding-persistence";
import {
  isBlockingPhase,
  KnownFlag,
  type OnboardingHost,
} from "@repo/api/src/types/onboarding-phase";
import {
  type QueryClient,
  type UseQueryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useApiClient } from "../../shared/api/use-api-client";
import { useOptionalAuthSnapshot } from "../../shared/auth/use-auth-snapshot";
import { mutationToastMeta } from "../../shared/query/query-client";
import {
  isGuidedOnboardingCommandRefusal,
  markGuidedOnboardingEventRefused,
} from "../lib/guided-onboarding-event-support";
import type { OnboardingTransitionAnalyticsOutcome } from "../lib/onboarding-funnel-analytics";
import {
  chooseActiveOrganization,
  organizationActiveFlag,
  transitionOnboarding,
} from "../lib/onboarding-transitions";
import { onboardingKeys } from "./use-onboarding";
import { useOnboardingFunnelAnalytics } from "./use-onboarding-analytics";

const SNAPSHOT_STALE_TIME_MS = 5 * 60 * 1000;

export const guidedOnboardingKeys = {
  all: ["onboarding", "guided"] as const,

  snapshot: (
    host: OnboardingHost,
    orgId: string | null,
    userId: string | null
  ) => [...guidedOnboardingKeys.all, "snapshot", host, orgId, userId] as const,
};

export function useGuidedOnboardingSnapshot(
  host: OnboardingHost,
  options?: Omit<
    UseQueryOptions<GuidedOnboardingSnapshot>,
    "queryKey" | "queryFn"
  >
) {
  const apiClient = useApiClient();
  const { isLoaded, orgId, userId } = useOptionalAuthSnapshot();

  return useQuery({
    queryKey: guidedOnboardingKeys.snapshot(host, orgId, userId),
    queryFn: async () => {
      const body = await apiClient.get<unknown>(
        `${GUIDED_ONBOARDING_SNAPSHOT_PATH}?host=${encodeURIComponent(host)}`
      );
      return guidedOnboardingSnapshotSchema.parse(body);
    },
    staleTime: SNAPSHOT_STALE_TIME_MS,
    ...options,

    enabled: isLoaded && userId !== null && (options?.enabled ?? true),
  });
}

export type GuidedOnboardingTransitionInput = {
  snapshot: GuidedOnboardingSnapshot;
  event: OnboardingEventInput;

  analytics?: OnboardingTransitionAnalyticsOutcome;

  alreadyCaptured?: boolean;
};

export function useGuidedOnboardingTransition({
  analysisStarted,
  experienceVariant,
  host,
  pendingOrganizationInvitation = false,
  syncConsentRecorded = KnownFlag.Unknown,
}: {
  analysisStarted: boolean;
  /** The account holds a pending invitation to another organization. */
  pendingOrganizationInvitation?: boolean;

  syncConsentRecorded?: KnownFlag;

  experienceVariant: string;
  host: OnboardingHost;
}) {
  const apiClient = useApiClient();
  const queryClient = useQueryClient();
  const auth = useOptionalAuthSnapshot();
  const { orgId, userId } = auth;
  const { captureTransition } = useOnboardingFunnelAnalytics(host);

  return useMutation({
    mutationFn: async ({
      alreadyCaptured = false,
      analytics,
      event,
      snapshot,
    }: GuidedOnboardingTransitionInput) => {
      const organizationActive = organizationActiveFlag(auth);
      const priorState = chooseActiveOrganization(
        restoreOnboardingState(snapshot.state, host).state,
        organizationActive
      );
      const context = {
        ...snapshot.context,
        analysisStarted,
        host,
        organizationActive,
        ...(pendingOrganizationInvitation
          ? { pendingOrganizationInvitation: true as const }
          : {}),
        syncConsentRecorded,
      };
      const result = transitionOnboarding(priorState, event, context);
      if (result.status === "rejected") {
        throw new Error(
          `Guided onboarding rejected ${event.type}: ${result.reason}`
        );
      }

      if (!alreadyCaptured) {
        captureTransition({
          context,
          event,
          nextState: result.state,
          outcome: analytics,
          priorState,
        });
      }
      const command: GuidedOnboardingTransitionRequest = {
        commandId: globalThis.crypto.randomUUID(),
        event,
        experienceVariant: snapshot.experienceVariant ?? experienceVariant,
        host,
        revision: snapshot.revision,
        state: serializeOnboardingState(result.state),
      };
      const body = await apiClient.post<unknown>(
        GUIDED_ONBOARDING_TRANSITION_PATH,
        command
      );
      return body === null ? null : guidedOnboardingSnapshotSchema.parse(body);
    },

    meta: mutationToastMeta({ suppressDefaultErrorToast: true }),

    onMutate: () => ({ orgId, userId }),

    onError: (error, input, context) => {
      if (isGuidedOnboardingCommandRefusal(error)) {
        markGuidedOnboardingEventRefused(input.event.type);
      }
      queryClient.invalidateQueries({
        queryKey: guidedOnboardingKeys.snapshot(
          host,
          context?.orgId ?? orgId,
          context?.userId ?? userId
        ),
      });
    },
    onSuccess: (snapshot, _input, context) => {
      const key = guidedOnboardingKeys.snapshot(
        host,
        context.orgId,
        context.userId
      );
      if (snapshot === null) {
        queryClient.invalidateQueries({ queryKey: key });
        return;
      }
      queryClient.setQueryData(key, snapshot);
      resetStatusLeftIncomplete(queryClient, host, snapshot, context);
    },
  });
}

function resetStatusLeftIncomplete(
  queryClient: QueryClient,
  host: OnboardingHost,
  snapshot: GuidedOnboardingSnapshot,
  identity: { orgId: string | null; userId: string | null }
) {
  if (
    isBlockingPhase(restoreOnboardingState(snapshot.state, host).state.phase)
  ) {
    return;
  }
  const statusKey = onboardingKeys.status(identity.orgId, identity.userId);
  if (
    queryClient.getQueryData<OnboardingStatus>(statusKey)?.wizardCompleted !==
    false
  ) {
    return;
  }
  queryClient.resetQueries({ queryKey: statusKey });
}
