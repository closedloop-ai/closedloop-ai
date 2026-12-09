import { HELP_COMPLETE_SURFACE_FLAG_KEY } from "@repo/api/src/types/help-complete-surface-flag";
import type { Metadata } from "next";
import { FeatureFlagRouteGate } from "@/components/feature-flag-route-gate";
import { RouteChromeFallback } from "@/components/route-chrome-fallback";
import { env } from "@/env";
import { Header } from "../../components/header";
import { WebHelpSurfaceHost } from "./components/help-surface-host";

const HELP_BREADCRUMBS = [{ label: "Help" }];

export const metadata: Metadata = {
  title: "Help",
  description: "Product documentation, searchable from inside the app",
};

export default function HelpPage() {
  return (
    <FeatureFlagRouteGate
      flag={HELP_COMPLETE_SURFACE_FLAG_KEY}
      pending={<RouteChromeFallback breadcrumbs={HELP_BREADCRUMBS} />}
    >
      <div className="flex min-h-0 flex-1 flex-col">
        <Header breadcrumbs={HELP_BREADCRUMBS} />
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <WebHelpSurfaceHost
            docsSiteUrl={
              env.NEXT_PUBLIC_DOCS_URL ?? `${env.NEXT_PUBLIC_WEB_URL}/docs`
            }
          />
        </div>
      </div>
    </FeatureFlagRouteGate>
  );
}
