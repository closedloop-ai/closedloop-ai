"use client";

import { ClientRedirect } from "@repo/app/shared/components/client-redirect";
import { WEB_CANONICAL_LANDING_HREF } from "@repo/app/shared/lib/primary-nav-destinations";
import { useOrgSlug } from "@/hooks/use-org-slug";

export default function App() {
  const orgSlug = useOrgSlug();

  return <ClientRedirect href={`/${orgSlug}${WEB_CANONICAL_LANDING_HREF}`} />;
}
