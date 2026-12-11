import type { ComponentType } from "react";
import { LivePage } from "./live-page";
import { LIVE_ORG_SLUG, type LiveRoute } from "./live-route";

export function DocumentRoutePage({
  activePath,
  container: Container,
  slug,
}: {
  activePath: string;
  container: ComponentType<{ slug: string }>;
  slug: string;
}) {
  return (
    <LivePage activePath={activePath}>
      <Container slug={slug} />
    </LivePage>
  );
}

export function documentRoute(
  segment: string,
  slug: string,
  version?: number
): LiveRoute {
  const path = `/${LIVE_ORG_SLUG}/${segment}/${slug}`;
  return {
    params: { slug },
    path: version === undefined ? path : `${path}?version=${version}`,
  };
}
