import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { useSidebar } from "@closedloop-ai/design-system/components/ui/sidebar";
import { PendingOnboardingStep } from "@repo/api/src/types/onboarding-phase";
import {
  GETTING_STARTED_ACTION_CLASS_NAME,
  GETTING_STARTED_CARD_CLASS_NAME,
} from "@repo/app/onboarding/components/getting-started-card-shell";
import {
  type GuidedGettingStartedView,
  useGuidedGettingStartedView,
} from "@repo/app/onboarding/hooks/use-guided-getting-started-view";
import { InviteTeamDialog } from "@repo/app/organizations/components/invite-team-dialog";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { DesktopAuthStatus } from "../../../shared/contracts";
import {
  hasRecordedSyncConsent,
  type SyncConsentRecord,
} from "../../../shared/sync-consent";
import { useDesktopAuth } from "../../shared-agent-sessions/desktop-auth-provider";
import {
  inviteSpotlightDismissedStorageKey,
  readFlag,
  writeFlag,
} from "../dashboard/dashboard-storage-keys";
import { useBlockingOnboardingModalOpen } from "./blocking-onboarding-modal-store";
import { readSettingsInviteSpotlightAnswers } from "./invite-spotlight-settings-answers";
import { useDesktopGuidedGettingStartedInput } from "./use-desktop-guided-getting-started-input";
import { useSyncConsentRecord } from "./use-sync-consent-record";

export const INVITE_SPOTLIGHT_TITLE = "Share with your team";
export const INVITE_SPOTLIGHT_BODY =
  "Invite your team to see their sessions and the agentic components they are using.";
export const INVITE_SPOTLIGHT_DISMISS_LABEL = "Maybe later";
export const INVITE_SPOTLIGHT_INVITE_LABEL = "Invite your team";

type InviteSpotlightState = {
  /** Whether the nudge is owed right now. The card adds the sidebar's own test. */
  open: boolean;
  /**
   * "Maybe later". With the nudge inline there is no outside-click or Escape
   * to close it, so this and {@link InviteSpotlightState.onInvite} are the only
   * two answers (ISS-14699).
   */
  onDismiss: () => void;
  onInvite: () => void;
};

const DORMANT: InviteSpotlightState = {
  open: false,
  onDismiss: () => {
    // No provider, nothing to answer.
  },
  onInvite: () => {},
};

const InviteSpotlightContext = createContext<InviteSpotlightState>(DORMANT);

type InviteSpotlightDismissal = {
  organizationId: string | null;
  dismissed: boolean;
};

const UNREAD_DISMISSAL: InviteSpotlightDismissal = {
  organizationId: null,
  dismissed: false,
};

/**
 * Whether the arrival invite nudge should be on screen.
 *
 * Pure, so the decision is testable without a window, a bridge or a flag
 * snapshot. Every arm is a withhold: a nudge that shows at the wrong moment
 * (over the blocking consent takeover, at a guest with no org to invite anyone
 * into, or at someone who already said "Maybe later") is worse than one that
 * waits for the next launch.
 */
export function shouldShowInviteSpotlight({
  authStatus,
  guidedOnboardingOpen,
  organizationId,
  record,
  recordResolved,
  dismissal,
}: {
  authStatus: DesktopAuthStatus;
  /**
   * ISS-11315 Defect 5: the guided onboarding takeover is on screen.
   *
   * The wizard's own Continue on the sync step calls `recordSyncConsent`, which
   * flips `hasRecordedSyncConsent` — and every other arm here was already
   * satisfied by then, so the nudge opened UNDER the wizard while it advanced
   * to its own invite step. Measured on the operator's 2026-09-27 recording:
   * up at 109.875s behind the dialog, gone by 110.875s, never answered.
   *
   * It was not cosmetic while the nudge was a Radix `Popover` (until
   * ISS-14699): a popover closes on focus-outside, the wizard takes focus on
   * every step change, and every close ran `answer()`, so the auto-close
   * PERMANENTLY consumed the arrival nudge for that org. The inline card has
   * no auto-close, but the arm stays a withhold rather than a delay or a CSS
   * hide: a nudge restating the wizard's own invite step underneath it is
   * still the wrong moment, and an invisible card is still in the tab order.
   */
  guidedOnboardingOpen: boolean;
  organizationId: string | null;

  record: SyncConsentRecord | null;
  recordResolved: boolean;
  dismissal: InviteSpotlightDismissal;
}): boolean {
  if (authStatus !== DesktopAuthStatus.Authenticated) {
    return false;
  }
  if (guidedOnboardingOpen) {
    return false;
  }

  if (organizationId === null) {
    return false;
  }

  if (!(recordResolved && record)) {
    return false;
  }
  if (!hasRecordedSyncConsent(record, organizationId)) {
    return false;
  }

  // this one. Withhold rather than flash the card for one frame and retract it.
  if (dismissal.organizationId !== organizationId) {
    return false;
  }
  return !dismissal.dismissed;
}

export function InviteSpotlightProvider({ children }: { children: ReactNode }) {
  const { state } = useDesktopAuth();

  const guidedOnboardingOpen = useBlockingOnboardingModalOpen();
  const { record, isResolved } = useSyncConsentRecord(state.userId);
  const organizationId = state.organizationId;

  const identityKey = `${state.userId ?? ""}:${organizationId ?? ""}`;
  const [dismissal, setDismissal] =
    useState<InviteSpotlightDismissal>(UNREAD_DISMISSAL);

  const [inviteOpenFor, setInviteOpenFor] = useState<string | null>(null);

  useEffect(() => {
    if (
      organizationId === null ||
      readFlag(inviteSpotlightDismissedStorageKey(organizationId))
    ) {
      setDismissal({ organizationId, dismissed: organizationId !== null });
      return;
    }

    let cancelled = false;
    readSettingsInviteSpotlightAnswers()
      .then((answered) => {
        if (!cancelled) {
          setDismissal({
            organizationId,
            dismissed: answered.includes(organizationId),
          });
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [organizationId]);

  const answer = useCallback(() => {
    if (organizationId === null) {
      return;
    }
    writeFlag(inviteSpotlightDismissedStorageKey(organizationId));
    setDismissal({ organizationId, dismissed: true });
  }, [organizationId]);

  const show = shouldShowInviteSpotlight({
    authStatus: state.status,
    dismissal,
    guidedOnboardingOpen,
    organizationId,
    record,
    recordResolved: isResolved,
  });

  const value = useMemo<InviteSpotlightState>(
    () => ({
      open: show,
      onDismiss: answer,
      onInvite: () => {
        answer();
        setInviteOpenFor(identityKey);
      },
    }),
    [answer, identityKey, show]
  );

  return (
    <InviteSpotlightContext.Provider value={value}>
      {children}
      {/* Owned here rather than inside the card: below 768px the card lives in
          an offcanvas sheet that is UNMOUNTED when it closes, and the dialog
          must outlive that. One controlled instance, both breakpoints.

          KEYED by identity so a sign-out discards it outright. The dialog keeps
          entered addresses across a dismissal, and this provider outlives the
          user who typed them. */}
      <InviteTeamDialog
        key={identityKey}
        onOpenChange={(next) => setInviteOpenFor(next ? identityKey : null)}
        open={inviteOpenFor === identityKey}
      />
    </InviteSpotlightContext.Provider>
  );
}

export function useInviteSpotlight(): InviteSpotlightState {
  return useContext(InviteSpotlightContext);
}

/** `useSidebar().state`'s expanded literal; the design system exports the type, not a value. */
const SIDEBAR_EXPANDED: ReturnType<typeof useSidebar>["state"] = "expanded";

/**
 * ISS-14699: the arrival nudge as an inline card at the bottom of the sidebar,
 * in the footer's own flow. It was a floating pop-up hung off the sidebar's
 * invite control or the topbar's sidebar toggle, and at 640 and 1440px that
 * pop-up sat over the breadcrumb, the time range and Filters. A card in the
 * layout cannot cover anything.
 *
 * Rendered only while the sidebar is ON SCREEN. Below 768px the sidebar is an
 * offcanvas sheet (its content is unmounted while closed), and at desktop width
 * a collapsed `collapsible="offcanvas"` sidebar is still mounted but translated
 * off the left edge, so a card there would still be in the tab order with
 * nobody able to see it. Either way the nudge waits, unanswered, and shows once
 * the sidebar is open.
 */
export function InviteSpotlightCard() {
  const spotlight = useInviteSpotlight();
  // Split so the sidebar read only runs while the nudge is owed: hosts that
  // mount the footer without a provider (stories, suites) never reach it.
  return spotlight.open ? <OnScreenInviteSpotlightCard /> : null;
}

function OnScreenInviteSpotlightCard() {
  const spotlight = useInviteSpotlight();
  const { isMobile, openMobile, state } = useSidebar();
  const gettingStarted = useGuidedGettingStartedView(
    useDesktopGuidedGettingStartedInput()
  );
  const sidebarOnScreen = isMobile ? openMobile : state === SIDEBAR_EXPANDED;

  if (!sidebarOnScreen || gettingStartedHoldsInvite(gettingStarted)) {
    return null;
  }
  return (
    <section
      aria-label={INVITE_SPOTLIGHT_TITLE}
      className={GETTING_STARTED_CARD_CLASS_NAME}
      data-invite-spotlight=""
    >
      <div className="flex flex-col gap-1">
        <p className="font-medium text-sidebar-foreground text-xs">
          {INVITE_SPOTLIGHT_TITLE}
        </p>
        <p className="text-muted-foreground text-xs leading-relaxed">
          {INVITE_SPOTLIGHT_BODY}
        </p>
      </div>
      <Button
        className={GETTING_STARTED_ACTION_CLASS_NAME}
        onClick={spotlight.onInvite}
        size="sm"
        type="button"
      >
        {INVITE_SPOTLIGHT_INVITE_LABEL}
      </Button>
      <Button
        className={GETTING_STARTED_ACTION_CLASS_NAME}
        onClick={spotlight.onDismiss}
        size="sm"
        type="button"
        variant="ghost"
      >
        {INVITE_SPOTLIGHT_DISMISS_LABEL}
      </Button>
    </section>
  );
}

/**
 * Whether the sidebar's Getting started card is asking "Invite teammates"
 * itself, in which case the invite card waits, unanswered.
 *
 * Nerys, 2026-12-02 (PR #10285 review): hide the invite card while the Getting
 * started card is showing its Invite teammates step; it may show once that step
 * is done or the Getting started card is gone.
 */
export function gettingStartedHoldsInvite(
  view: GuidedGettingStartedView
): boolean {
  return view.kind === "step" && view.step === PendingOnboardingStep.InviteTeam;
}
