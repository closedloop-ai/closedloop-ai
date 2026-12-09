import { DesktopAuthorizeConsent } from "@repo/app/onboarding/components/desktop-authorize-consent";
import { resolveDesktopRunAccountCreated } from "@/lib/desktop-authorize-run-account-created";

export default async function DesktopAuthorizePage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ orgSlug }, resolvedSearchParams] = await Promise.all([
    params,
    searchParams,
  ]);
  const accountCreated = await resolveDesktopRunAccountCreated({
    searchParams: resolvedSearchParams,
  });

  return (
    <DesktopAuthorizeConsent
      accountCreated={accountCreated}
      requestedOrgSlug={orgSlug}
      searchParams={resolvedSearchParams}
    />
  );
}
