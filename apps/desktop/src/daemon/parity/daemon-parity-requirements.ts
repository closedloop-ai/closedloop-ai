import { DaemonParityTicket } from "./daemon-parity-tickets.js";

export const Prd869Section = {
  OutcomeAndProductContract: "outcome-and-product-contract",
  EvidenceBaseline: "evidence-baseline-and-current-readiness",
  IntendedCustomerJourney: "intended-customer-journey",
  ExistingImplementation: "existing-implementation-to-leverage",
  AccountOrganizationContinuity:
    "required-work-account-and-organization-continuity",
  HooksIntegrationParity: "required-work-hooks-and-integration-parity",
  SynchronizationConsent: "synchronization-choices-and-consent-requirements",
  InstallationLifecycleSupport: "installation-lifecycle-and-support-experience",
  DeliveryWorkPackages: "delivery-work-packages",
  LaunchAcceptanceProof: "launch-acceptance-and-proof",
  AdversarialReviewFindings: "adversarial-review-findings-and-fixes",
  ImplementationSources: "implementation-sources",
} as const;
export type Prd869Section = (typeof Prd869Section)[keyof typeof Prd869Section];

export type DaemonParityRequirement = {
  id: string;
  section: Prd869Section;
  owner: DaemonParityTicket;
  basis: string;
};

const S = Prd869Section;
const T = DaemonParityTicket;

export const DAEMON_PARITY_REQUIREMENTS: readonly DaemonParityRequirement[] = [
  {
    id: S.OutcomeAndProductContract,
    section: S.OutcomeAndProductContract,
    owner: T.ReleaseRecord,
    basis: "t16@v1#AC-001",
  },
  {
    id: S.EvidenceBaseline,
    section: S.EvidenceBaseline,
    owner: T.ReleaseCandidate,
    basis: "t10@v1#AC-001",
  },
  {
    id: S.IntendedCustomerJourney,
    section: S.IntendedCustomerJourney,
    owner: T.OnboardingQualification,
    basis: "t15@v1#AC-001",
  },
  {
    id: "J1",
    section: S.IntendedCustomerJourney,
    owner: T.CommercialEntry,
    basis: "t11@v1#AC-001",
  },
  {
    id: "J2",
    section: S.IntendedCustomerJourney,
    owner: T.SetupReadiness,
    basis: "t08@v1#AC-003",
  },
  {
    id: "J3",
    section: S.IntendedCustomerJourney,
    owner: T.OnboardingQualification,
    basis: "t15@v1#AC-003",
  },
  {
    id: "J4",
    section: S.IntendedCustomerJourney,
    owner: T.AccountOrgContinuation,
    basis: "t03@v1#AC-001",
  },
  {
    id: "J5",
    section: S.IntendedCustomerJourney,
    owner: T.AccountOrgContinuation,
    basis: "t03@v1#AC-003",
  },
  {
    id: "J6",
    section: S.IntendedCustomerJourney,
    owner: T.PrivacyQualification,
    basis: "t12@v1#AC-002",
  },
  {
    id: "J7",
    section: S.IntendedCustomerJourney,
    owner: T.ParityQualification,
    basis: "t14@v1#AC-003",
  },
  {
    id: "J8",
    section: S.IntendedCustomerJourney,
    owner: T.SetupReadiness,
    basis: "t08@v1#AC-002",
  },
  {
    id: S.ExistingImplementation,
    section: S.ExistingImplementation,
    owner: T.ReleaseRecord,
    basis: "t16@v1#AC-006",
  },
  {
    id: S.AccountOrganizationContinuity,
    section: S.AccountOrganizationContinuity,
    owner: T.OnboardingQualification,
    basis: "t15@v1#AC-002",
  },
  {
    id: "S5.device-request-context",
    section: S.AccountOrganizationContinuity,
    owner: T.DeviceRequestContext,
    basis: "t02@v1#AC-001",
  },
  {
    id: "S5.persistent-onboarding-completion",
    section: S.AccountOrganizationContinuity,
    owner: T.OnboardingCompletion,
    basis: "t04@v1#AC-001",
  },
  {
    id: S.HooksIntegrationParity,
    section: S.HooksIntegrationParity,
    owner: T.ParityQualification,
    basis: "t14@v1#AC-001",
  },
  {
    id: "S6.capability-configuration-matrix",
    section: S.HooksIntegrationParity,
    owner: T.Manifest,
    basis: "t01@v1#AC-002",
  },
  {
    id: "S6.claude-live-capture-hooks",
    section: S.HooksIntegrationParity,
    owner: T.ClaudeHookLifecycle,
    basis: "t05@v1#AC-002",
  },
  {
    id: "S6.codex-otel-receiver-ready",
    section: S.HooksIntegrationParity,
    owner: T.CodexOtelReconcile,
    basis: "t06@v1#AC-001",
  },
  {
    id: "S6.daemon-only-local-controls",
    section: S.HooksIntegrationParity,
    owner: T.LocalControls,
    basis: "t07@v1#AC-001",
  },
  {
    id: "S6.integration-readiness-inventory",
    section: S.HooksIntegrationParity,
    owner: T.SetupReadiness,
    basis: "t08@v1#AC-001",
  },
  {
    id: S.SynchronizationConsent,
    section: S.SynchronizationConsent,
    owner: T.PrivacyQualification,
    basis: "t12@v1#AC-002",
  },
  {
    id: S.InstallationLifecycleSupport,
    section: S.InstallationLifecycleSupport,
    owner: T.LifecycleQualification,
    basis: "t13@v1#AC-001",
  },
  {
    id: "S8.first-party-bootstrap",
    section: S.InstallationLifecycleSupport,
    owner: T.Bootstrap,
    basis: "t09@v1#AC-001",
  },
  {
    id: "S8.packaged-release-provenance",
    section: S.InstallationLifecycleSupport,
    owner: T.ReleaseCandidate,
    basis: "t10@v1#AC-005",
  },
  {
    id: "S8.public-lifecycle-guidance",
    section: S.InstallationLifecycleSupport,
    owner: T.CommercialEntry,
    basis: "t11@v1#AC-003",
  },
  {
    id: S.DeliveryWorkPackages,
    section: S.DeliveryWorkPackages,
    owner: T.ReleaseRecord,
    basis: "t16@v1#AC-006",
  },
  {
    id: "WP1",
    section: S.DeliveryWorkPackages,
    owner: T.CommercialEntry,
    basis: "t11@v1#AC-002",
  },
  {
    id: "WP2",
    section: S.DeliveryWorkPackages,
    owner: T.OnboardingQualification,
    basis: "t15@v1#AC-002",
  },
  {
    id: "WP3",
    section: S.DeliveryWorkPackages,
    owner: T.ParityQualification,
    basis: "t14@v1#AC-001",
  },
  {
    id: "WP4",
    section: S.DeliveryWorkPackages,
    owner: T.ReleaseRecord,
    basis: "t16@v1#AC-001",
  },
  {
    id: S.LaunchAcceptanceProof,
    section: S.LaunchAcceptanceProof,
    owner: T.ReleaseRecord,
    basis: "t16@v1#AC-002",
  },
  {
    id: S.AdversarialReviewFindings,
    section: S.AdversarialReviewFindings,
    owner: T.ReleaseRecord,
    basis: "t16@v1#AC-001",
  },
  {
    id: "F1",
    section: S.AdversarialReviewFindings,
    owner: T.PrivacyQualification,
    basis: "t12@v1#AC-001",
  },
  {
    id: "F2",
    section: S.AdversarialReviewFindings,
    owner: T.OnboardingQualification,
    basis: "t15@v1#AC-004",
  },
  {
    id: "F3",
    section: S.AdversarialReviewFindings,
    owner: T.ParityQualification,
    basis: "t14@v1#AC-002",
  },
  {
    id: "F4",
    section: S.AdversarialReviewFindings,
    owner: T.LifecycleQualification,
    basis: "t13@v1#AC-004",
  },
  {
    id: S.ImplementationSources,
    section: S.ImplementationSources,
    owner: T.Manifest,
    basis: "t01@v1#AC-001",
  },
];
