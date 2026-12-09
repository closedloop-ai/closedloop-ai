"use client";

import {
  useAuth,
  useClerk,
  useOrganization,
  useOrganizationList,
} from "@repo/auth/client";
import { useNavigation } from "@repo/navigation/use-navigation";
import { Loader2Icon } from "lucide-react";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import StaffParsingBugFlagProvider from "./staff-parsing-bug-flag-provider";

type OrgIdentityProviderProps = {
  readonly orgSlug: string;
  readonly bypassClientOrgGate?: boolean;
  readonly children: ReactNode;
};

export default function OrgIdentityProvider({
  orgSlug,
  bypassClientOrgGate = false,
  children,
}: OrgIdentityProviderProps) {
  const navigation = useNavigation();
  const { setActive } = useClerk();
  const { orgSlug: activeOrgSlug, isLoaded: authLoaded } = useAuth();
  const { organization: activeOrg, isLoaded: activeOrgLoaded } =
    useOrganization();
  const { userMemberships, isLoaded } = useOrganizationList({
    userMemberships: { infinite: true },
  });
  const [switching, setSwitching] = useState(false);
  const switchFailed = useRef(false);

  const {
    data: membershipData,
    isLoading: membershipsLoading,
    hasNextPage,
    fetchNext,
  } = userMemberships;

  const onRequestedOrg =
    bypassClientOrgGate || (authLoaded && activeOrgSlug === orgSlug);

  const allPagesLoaded = isLoaded && !membershipsLoading && !hasNextPage;
  const membership = isLoaded
    ? membershipData?.find((m) => m.organization.slug === orgSlug)
    : undefined;

  useEffect(() => {
    if (
      onRequestedOrg ||
      !isLoaded ||
      membershipsLoading ||
      membership ||
      !hasNextPage
    ) {
      return;
    }
    fetchNext?.();
  }, [
    onRequestedOrg,
    isLoaded,
    membershipsLoading,
    membership,
    hasNextPage,
    fetchNext,
  ]);

  useEffect(() => {
    if (
      onRequestedOrg ||
      switching ||
      switchFailed.current ||
      !(membership && activeOrgLoaded) ||
      membership.organization.id === activeOrg?.id
    ) {
      return;
    }

    setSwitching(true);
    setActive({ organization: membership.organization.id })
      .then(() => {
        navigation.refresh();
      })
      .catch(() => {
        switchFailed.current = true;
      })
      .finally(() => {
        setSwitching(false);
      });
  }, [
    onRequestedOrg,
    switching,
    membership,
    activeOrgLoaded,
    activeOrg?.id,
    setActive,
    navigation,
  ]);

  if (onRequestedOrg) {
    return (
      <StaffParsingBugFlagProvider>{children}</StaffParsingBugFlagProvider>
    );
  }

  if (switchFailed.current) {
    notFound();
  }

  if (authLoaded && allPagesLoaded && !membership) {
    notFound();
  }

  return <FullPageSpinner />;
}

function FullPageSpinner() {
  return (
    <div className="flex h-screen items-center justify-center">
      <Loader2Icon className="h-6 w-6 animate-spin" />
    </div>
  );
}
