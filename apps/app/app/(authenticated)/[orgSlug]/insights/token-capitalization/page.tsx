import { TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import type { Metadata } from "next";
import { FeatureFlagRouteGate } from "@/components/feature-flag-route-gate";
import { TokenCapitalizationPageClient } from "./page-client";

export function generateMetadata(): Metadata {
  return {
    title: "Token capitalization",
    description:
      "AI service costs by team, project and activity, with the evidence behind their accounting treatment",
  };
}

export default function TokenCapitalizationPage() {
  return (
    <FeatureFlagRouteGate flag={TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY}>
      <TokenCapitalizationPageClient />
    </FeatureFlagRouteGate>
  );
}
