"use client";

import {
  type InboxArtifactTarget,
  InboxV2Host,
} from "@repo/app/inbox/components/inbox-v2-host";
import { INBOX_NAV_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { Header } from "@/app/(authenticated)/components/header";
import { FeatureFlagRouteGate } from "@/components/feature-flag-route-gate";
import { RouteChromeFallback } from "@/components/route-chrome-fallback";
import { InboxArtifactEmbed } from "./inbox-artifact-embed";

const INBOX_LABEL = "Inbox";

export default function InboxPage() {
  return (
    <FeatureFlagRouteGate
      flag={INBOX_NAV_FEATURE_FLAG_KEY}
      pending={<RouteChromeFallback breadcrumbs={[{ label: INBOX_LABEL }]} />}
    >
      <div className="flex min-h-0 flex-1 flex-col">
        <Header breadcrumbs={[{ label: INBOX_LABEL }]} />
        <InboxV2Host renderArtifact={renderEmbed} />
      </div>
    </FeatureFlagRouteGate>
  );
}

function renderEmbed(target: InboxArtifactTarget) {
  return <InboxArtifactEmbed target={target} />;
}
