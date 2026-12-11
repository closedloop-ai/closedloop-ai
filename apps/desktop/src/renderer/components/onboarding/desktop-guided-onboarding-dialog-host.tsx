import { onboardingAccountModesForOutcome } from "@repo/api/src/types/onboarding-analytics";
import { restoreOnboardingState } from "@repo/api/src/types/onboarding-persistence";
import {
  OnboardingHost,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase";
import { resolveGitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { ClosedloopBrandLockup } from "@repo/app/onboarding/components/closedloop-brand-lockup";
import { GuidedOnboardingDialogHost } from "@repo/app/onboarding/components/guided-onboarding-dialog-host";
import type { OrganizationDetails } from "@repo/app/onboarding/components/guided-onboarding-types";
import { createAccountEstablishedEvent } from "@repo/app/onboarding/lib/guided-onboarding-events";
import { useNavigation } from "@repo/navigation/use-navigation";
import { usePath } from "@repo/navigation/use-path";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { DesktopAuthStatus } from "../../../shared/contracts";
import { useOnboardingSessionDiscovery } from "../../hooks/use-onboarding-session-discovery";
import { hrefForNavId, NavId } from "../../navigation/route-table";
import { useDesktopAuth } from "../../shared-agent-sessions/desktop-auth-provider";
import { useDesktopIdentity } from "../../shared-agent-sessions/use-desktop-identity";
import {
  DesktopGitHubConnectSurface,
  desktopGitHubConnectFailureMessage,
} from "../../shared-branches/desktop-github-connect-copy";
import { useDesktopGitHubIntegrationStatus } from "../../shared-branches/desktop-github-integration-status";
import { useStartupReadiness } from "../../startup-readiness/use-startup-readiness";
import {
  DesktopGitHubConnectState,
  useDesktopGitHubConnect,
} from "../branches/use-desktop-github-connect";
import { useAnalysisBannerHeightReporter } from "./analysis-banner-offset";
import { setBlockingOnboardingModalOpen } from "./blocking-onboarding-modal-store";
import { DesktopAuthFraming } from "./desktop-auth-copy";
import {
  clearGuidedOnboardingRunOverride,
  setGuidedOnboardingRunOverride,
} from "./guided-onboarding-run-override-store";
import { serializeBootstrapLogo } from "./serialize-bootstrap-logo";
import { SAVE_FAILED_MESSAGE } from "./sync-consent-committed-level";
import {
  deviceSyncConsentRecordedFlag,
  electedCloudSync,
  syncConsentRecordedFlag,
} from "./sync-consent-recorded-flag";
import { useDesktopSignIn } from "./use-desktop-sign-in";
import { useGuestGuidedOnboardingHandoff } from "./use-guest-guided-onboarding-handoff";
import { useGuestGuidedOnboardingRun } from "./use-guest-guided-onboarding-run";
import { canOfferAccount, useGuestOnboarding } from "./use-guest-onboarding";
import { useDeviceSyncConsentRecord } from "./use-sync-consent-record";

export function DesktopGuidedOnboardingDialogHost() {
  const { navigate } = useNavigation();
  const pathname = usePath();
  const auth = useDesktopAuth();
  const guest = useGuestOnboarding();
  const identity = useDesktopIdentity(auth.state.status, auth.state.userId);
  const githubStatus = useDesktopGitHubIntegrationStatus();
  const connectAction = resolveGitHubConnectAction({
    authenticated: auth.state.status === DesktopAuthStatus.Authenticated,
    status: githubStatus,
  });
  const githubConnect = useDesktopGitHubConnect({
    connectAction,
    returnTo: pathname,
    returnToDesktop: true,
  });
  const discovery = useOnboardingSessionDiscovery(true);
  const syncConsent = useDeviceSyncConsentRecord();
  const syncConsentRecorded = canOfferAccount(guest)
    ? deviceSyncConsentRecordedFlag(syncConsent.record)
    : syncConsentRecordedFlag(syncConsent.record, auth.state.organizationId);
  const startupReadiness = useStartupReadiness({
    analysis: { discovery: discovery.discovery, progress: discovery.progress },
    syncElected:
      auth.state.status === DesktopAuthStatus.Authenticated &&
      electedCloudSync(syncConsent.record, auth.state.organizationId),
  });
  const reportAnalysisBannerHeight = useAnalysisBannerHeightReporter();
  const signIn = useDesktopSignIn(DesktopAuthFraming.SignUp);
  const accountMode = onboardingAccountModesForOutcome(
    auth.state.accountOutcome
  );
  const dashboardHref = hrefForNavId(NavId.Dashboard);
  const accountEmail =
    identity.identity?.userId === auth.state.userId
      ? identity.identity.email
      : null;
  const organizationIdentity =
    identity.identity?.organizationId === auth.state.organizationId
      ? identity.identity
      : null;
  const organizationName = organizationIdentity?.organizationName ?? "";
  const navigateToDashboard = useCallback(() => {
    navigate(dashboardHref);
  }, [dashboardHref, navigate]);
  const createBootstrapOrganization = useCallback(
    async ({ name, slug, logoFile }: OrganizationDetails) => {
      const createOrganization = window.desktopApi?.createBootstrapOrganization;
      if (!createOrganization) {
        throw new Error("Desktop bootstrap organization bridge unavailable");
      }
      const result = await createOrganization({
        name,
        slug,
        ...(logoFile ? { logo: await serializeBootstrapLogo(logoFile) } : {}),
      });
      if (!result.ok) {
        throw new Error(result.error);
      }
    },
    []
  );
  const guestRun = useGuestGuidedOnboardingRun({
    accountMethod: signIn.pendingMethod,
    active: canOfferAccount(guest) || auth.state.awaitingOrganization === true,
    analysisStarted: discovery.started,
    onDashboardAvailable: navigateToDashboard,
    pendingUserId: auth.state.pendingUserId,
    organizationAwaiting: auth.state.awaitingOrganization === true,
    syncConsentRecorded,
  });
  const handoffRun = useGuestGuidedOnboardingHandoff({
    accountMode,
    active: auth.state.status === DesktopAuthStatus.Authenticated,
    analysisStarted: discovery.started,
    onDashboardAvailable: navigateToDashboard,
    organizationId: auth.state.organizationId,
    syncConsentRecorded,
    userId: auth.state.userId,
  });

  const run = guestRun ?? handoffRun;
  const runPhase = run?.snapshot
    ? restoreOnboardingState(run.snapshot.state, OnboardingHost.Desktop).state
        .phase
    : undefined;
  useEffect(() => {
    if (
      auth.state.awaitingOrganization !== true ||
      signIn.pendingMethod === null ||
      runPhase !== OnboardingPhase.Account ||
      !guestRun?.snapshot
    ) {
      return;
    }
    guestRun.postTransition(
      guestRun.snapshot,
      createAccountEstablishedEvent(signIn.pendingMethod),
      { analytics: { accountMode } }
    );
  }, [
    accountMode,
    auth.state.awaitingOrganization,
    guestRun,
    runPhase,
    signIn.pendingMethod,
  ]);
  const { clearError: clearSignInError } = signIn;
  useEffect(() => {
    if (runPhase !== OnboardingPhase.Account) {
      clearSignInError();
    }
  }, [clearSignInError, runPhase]);
  useLayoutEffect(() => {
    setGuidedOnboardingRunOverride(run);
  }, [run]);
  const publishedRun = useRef(run);
  publishedRun.current = run;
  useLayoutEffect(
    () => () => clearGuidedOnboardingRunOverride(publishedRun.current),
    []
  );

  return (
    <GuidedOnboardingDialogHost
      account={
        accountEmail ? { email: accountEmail, status: "signed-in" } : undefined
      }
      accountMode={accountMode}
      accountPendingMethod={signIn.pendingMethod}
      accountSignInError={signIn.error}
      allowStagedOrganizationLogo={auth.state.awaitingOrganization === true}
      analysisBannerOverride={startupReadiness}
      analysisSettled={discovery.settled}
      analysisStarted={discovery.started}
      brand={<ClosedloopBrandLockup />}
      dashboardActive={pathname === dashboardHref}
      desktopMode={true}
      discovery={discovery.discovery}
      githubConnectError={desktopGitHubConnectFailureMessage(
        githubConnect.connectState,
        DesktopGitHubConnectSurface.Panel
      )}
      githubConnecting={
        githubConnect.connectState === DesktopGitHubConnectState.Pending
      }
      githubStatus={githubStatus ?? null}
      host={OnboardingHost.Desktop}
      joinableOrganization={
        organizationName
          ? { name: organizationName, status: "available" }
          : undefined
      }
      onAccountSelect={({ email, method }) => signIn.onSelect(method, email)}
      onAnalysisAgreed={recordSessionAnalysisAgreement}
      onAnalysisBannerHeightChange={reportAnalysisBannerHeight}
      onBackFallback={() => navigate(dashboardHref)}
      onConnectGitHub={() => {
        githubConnect.connectGitHub().catch(() => undefined);
      }}
      onCreateOrganization={createBootstrapOrganization}
      onDashboardAvailable={navigateToDashboard}
      onOpenChange={setBlockingOnboardingModalOpen}
      onSignIn={() => {
        auth
          .beginSignIn(undefined, undefined, DesktopAuthFraming.SignIn)
          .catch(() => undefined);
      }}
      onSignOut={() => auth.signOut()}
      organizationChosen={Boolean(auth.state.organizationId)}
      organizationName={organizationName}
      organizationSlug={organizationIdentity?.organizationSlug ?? ""}
      progress={discovery.progress}
      run={run}
      syncConsentRecorded={syncConsentRecorded}
      syncSaveFailedMessage={SAVE_FAILED_MESSAGE}
    />
  );
}

function recordSessionAnalysisAgreement(): void {
  window.desktopApi?.recordSessionAnalysisAgreement?.().catch(() => undefined);
}
