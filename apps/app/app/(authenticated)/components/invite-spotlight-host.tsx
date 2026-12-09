"use client";

import { ChecklistItemId } from "@repo/api/src/types/onboarding";
import { InviteTeamDialog } from "@repo/app/organizations/components/invite-team-dialog";
import { useCurrentUser } from "@repo/app/users/hooks/use-users";
import { useOrganization } from "@repo/auth/client";
import { useCallback, useEffect, useState } from "react";
import { InviteSpotlight } from "./invite-spotlight";
import { useOnboardingChecklist } from "./use-onboarding-checklist";

function suppressionKey(orgId: string, userId: string): string {
  return `closedloop.invite-spotlight-dismissed.${orgId}.${userId}`;
}

export function InviteSpotlightHost() {
  const { data: currentUser } = useCurrentUser();
  const { organization } = useOrganization();
  const checklist = useOnboardingChecklist();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [dismissed, setDismissed] = useState<boolean | null>(null);

  const userId = currentUser?.id;
  const orgId = organization?.id;
  const scoped = userId !== undefined && orgId !== undefined;

  useEffect(() => {
    if (!scoped) {
      return;
    }
    try {
      setDismissed(
        localStorage.getItem(suppressionKey(orgId, userId)) !== null
      );
    } catch {
      setDismissed(false);
    }
  }, [scoped, orgId, userId]);

  const suppress = useCallback(() => {
    setDismissed(true);
    if (!scoped) {
      return;
    }
    try {
      localStorage.setItem(
        suppressionKey(orgId, userId),
        new Date().toISOString()
      );
    } catch {}
  }, [scoped, orgId, userId]);

  const handleInvite = useCallback(() => {
    setDialogOpen(true);
    suppress();
  }, [suppress]);

  const inviteRowIncomplete = checklist.items.some(
    (item) => item.id === ChecklistItemId.InviteMembers && !item.completed
  );

  const active =
    checklist.visible && inviteRowIncomplete && dismissed === false;

  return (
    <>
      <InviteSpotlight
        active={active}
        onDismiss={suppress}
        onInvite={handleInvite}
      />
      <InviteTeamDialog onOpenChange={setDialogOpen} open={dialogOpen} />
    </>
  );
}
