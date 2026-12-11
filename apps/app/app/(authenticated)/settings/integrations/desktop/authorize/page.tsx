import { DesktopAuthorizeConsent } from "@repo/app/onboarding/components/desktop-authorize-consent";
import { resolveDesktopRunAccountCreated } from "@/lib/desktop-authorize-run-account-created";

export default async function DesktopAuthorizeBarePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resolvedSearchParams = await searchParams;
  const accountCreated = await resolveDesktopRunAccountCreated({
    searchParams: resolvedSearchParams,
  });

  return (
    <DesktopAuthorizeConsent
      accountCreated={accountCreated}
      searchParams={resolvedSearchParams}
    />
  );
}
