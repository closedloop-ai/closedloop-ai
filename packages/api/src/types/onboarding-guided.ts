import { z } from "zod";
import {
  OnboardingEvent,
  type OnboardingEventInput,
} from "./onboarding-events.ts";
import {
  OnboardingRestoreOutcome,
  type PersistedOnboardingState,
  persistedOnboardingStateSchema,
  readableOnboardingStateSchema,
} from "./onboarding-persistence.ts";
import {
  AccountProvider,
  AccountStatus,
  KnownFlag,
  type OnboardingContext,
  OnboardingHost,
  OrganizationMembership,
  PendingOnboardingStep,
} from "./onboarding-phase.ts";

export type ServerOnboardingContext = Omit<
  OnboardingContext,
  | "host"
  | "analysisStarted"
  | "syncConsentRecorded"
  | "organizationActive"
  | "pendingOrganizationInvitation"
>;

export const GUIDED_ONBOARDING_SNAPSHOT_PATH = "/onboarding/guided/snapshot";
export const GUIDED_ONBOARDING_TRANSITION_PATH =
  "/onboarding/guided/transition";

export type GuidedOnboardingSnapshot = {
  attemptId: string | null;
  revision: number;
  experienceVariant: string | null;
  state: PersistedOnboardingState;
  restoreOutcome: OnboardingRestoreOutcome;
  context: ServerOnboardingContext;
  startedOnHost?: OnboardingHost;
};

const onboardingHostSchema: z.ZodType<OnboardingHost> = z.enum(
  Object.values(OnboardingHost) as [OnboardingHost, ...OnboardingHost[]]
);

export const guidedOnboardingSnapshotQuerySchema = z
  .object({ host: onboardingHostSchema })
  .strict();

export type GuidedOnboardingSnapshotQuery = z.infer<
  typeof guidedOnboardingSnapshotQuerySchema
>;

type BareOnboardingEvent = Exclude<
  OnboardingEvent,
  | typeof OnboardingEvent.AccountEstablished
  | typeof OnboardingEvent.ResumePendingStep
>;

const BARE_EVENT_TYPES: Record<BareOnboardingEvent, true> = {
  [OnboardingEvent.Start]: true,
  [OnboardingEvent.ContinueFromDiscovery]: true,
  [OnboardingEvent.SkipAccount]: true,
  [OnboardingEvent.OrganizationReady]: true,
  [OnboardingEvent.ContinueFromSyncPolicy]: true,
  [OnboardingEvent.SendInvitations]: true,
  [OnboardingEvent.SkipInvitations]: true,
  [OnboardingEvent.DownloadDesktopApp]: true,
  [OnboardingEvent.SkipDownload]: true,
  [OnboardingEvent.ConnectGitHub]: true,
  [OnboardingEvent.SkipGitHub]: true,
  [OnboardingEvent.DashboardEntered]: true,
  [OnboardingEvent.FinishTour]: true,
  [OnboardingEvent.DeferTour]: true,
  [OnboardingEvent.Back]: true,
};

const BARE_EVENTS = Object.keys(BARE_EVENT_TYPES) as [
  BareOnboardingEvent,
  ...BareOnboardingEvent[],
];

const onboardingEventInputSchema: z.ZodType<OnboardingEventInput> = z.union([
  z
    .object({
      type: z.literal(OnboardingEvent.AccountEstablished),
      provider: z.enum(
        Object.values(AccountProvider) as [
          AccountProvider,
          ...AccountProvider[],
        ]
      ),
    })
    .strict(),
  z
    .object({
      type: z.literal(OnboardingEvent.ResumePendingStep),
      step: z.enum(
        Object.values(PendingOnboardingStep) as [
          PendingOnboardingStep,
          ...PendingOnboardingStep[],
        ]
      ),
    })
    .strict(),
  z.object({ type: z.enum(BARE_EVENTS) }).strict(),
]);

const EXPERIENCE_VARIANT_MAX_LENGTH = 64;

export const ONBOARDING_REVISION_COLUMN_MAX = 2_147_483_647;

export const GUIDED_ONBOARDING_MAX_REVISION =
  ONBOARDING_REVISION_COLUMN_MAX - 1;

export const guidedOnboardingTransitionRequestSchema = z
  .object({
    commandId: z.uuid(),
    host: onboardingHostSchema,
    experienceVariant: z.string().min(1).max(EXPERIENCE_VARIANT_MAX_LENGTH),
    revision: z.int().min(0).max(GUIDED_ONBOARDING_MAX_REVISION),
    event: onboardingEventInputSchema,
    state: persistedOnboardingStateSchema,
  })
  .strict();

export type GuidedOnboardingTransitionRequest = z.infer<
  typeof guidedOnboardingTransitionRequestSchema
>;

export const GUIDED_ONBOARDING_STALE_REVISION_ERROR = "stale_revision";

export const GUIDED_ONBOARDING_UNREACHABLE_STATE_ERROR = "unreachable_state";

export type GuidedOnboardingTransitionResponse =
  GuidedOnboardingSnapshot | null;

const ORGANIZATION_MEMBERSHIP_VALUES = Object.values(
  OrganizationMembership
) as [OrganizationMembership, ...OrganizationMembership[]];
const ACCOUNT_STATUS_VALUES = Object.values(AccountStatus) as [
  AccountStatus,
  ...AccountStatus[],
];
const ACCOUNT_PROVIDER_VALUES = Object.values(AccountProvider) as [
  AccountProvider,
  ...AccountProvider[],
];
const KNOWN_FLAG_VALUES = Object.values(KnownFlag) as [
  KnownFlag,
  ...KnownFlag[],
];
const RESTORE_OUTCOME_VALUES = Object.values(OnboardingRestoreOutcome) as [
  OnboardingRestoreOutcome,
  ...OnboardingRestoreOutcome[],
];

const serverOnboardingContextSchema = z.object({
  membership: z.enum(ORGANIZATION_MEMBERSHIP_VALUES),
  accountStatus: z.enum(ACCOUNT_STATUS_VALUES),
  accountProvider: z.enum(ACCOUNT_PROVIDER_VALUES).nullable(),
  githubConnected: z.boolean(),
  githubDataConnectionStatusMeasured: z.preprocess(
    (value) => (value === true ? true : undefined),
    z.literal(true).optional()
  ),
  desktopAppDownloaded: z.boolean(),
  downloadSyncHold: z.preprocess(
    (value) => (value === true ? true : undefined),
    z.literal(true).optional()
  ),
  desktopSyncSucceeded: z.preprocess(
    (value) => (value === true ? true : undefined),
    z.literal(true).optional()
  ),
  organizationHasSyncedSessionData: z.enum(KNOWN_FLAG_VALUES),
  teamInvited: z.boolean(),
  tourCompleted: z.boolean(),
});

const _serverContextKeysCovered: Record<
  keyof ServerOnboardingContext,
  z.ZodTypeAny
> = serverOnboardingContextSchema.shape;

export const guidedOnboardingSnapshotSchema = z.object({
  attemptId: z.string().nullable(),
  revision: z.int().min(0).max(ONBOARDING_REVISION_COLUMN_MAX),
  experienceVariant: z.string().nullable(),
  state: readableOnboardingStateSchema,
  restoreOutcome: z.enum(RESTORE_OUTCOME_VALUES),
  context: serverOnboardingContextSchema,
  startedOnHost: onboardingHostSchema.optional().catch(undefined),
}) satisfies z.ZodType<GuidedOnboardingSnapshot>;

const _snapshotKeysCovered: Record<
  keyof GuidedOnboardingSnapshot,
  z.ZodTypeAny
> = guidedOnboardingSnapshotSchema.shape;
