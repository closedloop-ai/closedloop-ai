type DocsRedirect = { source: string; destination: string; permanent: true };

const RETIRED_DOCS_PAGES: ReadonlyArray<readonly [string, string]> = [
  ["getting-started/first-launch", "getting-started/first-run"],
  ["integrations/github", "getting-started/connect-github"],
  ["integrations/:path*", "getting-started"],
  ["collaboration/teams-and-orgs", "getting-started/invite-your-team"],
  ["collaboration/:path*", "getting-started/invite-your-team"],
  ["workflows/planning-with-codex", "workflows/plan-with-codex-debate"],
  ["mechanisms/code-review", "workflows/code-review"],
  ["mechanisms/plugins/code-review", "workflows/code-review"],
  ["mechanisms/bootstrap", "workflows/bootstrap-a-repo"],
  ["mechanisms/plugins/bootstrap", "workflows/bootstrap-a-repo"],
  ["mechanisms/self-learning", "workflows/push-pull-learnings"],
  ["mechanisms/plugins/self-learning", "workflows/push-pull-learnings"],
  ["mechanisms/plugins/:path*", "getting-started/install-plugins"],
  ["mechanisms/desktop-client", "getting-started/install-desktop"],
  ["mechanisms/desktop-settings", "getting-started/install-desktop"],
  ["resources/gateway-endpoints-reference", "mechanisms/desktop-gateway"],
  ["resources/faq", "resources/troubleshooting"],
  ...[
    "agent-components",
    "agents-api",
    "aggregated-data",
    "approvals-and-sandbox",
    "artifacts",
    "branches",
    "cloud-relay",
    "context-packs",
    "hooks",
    "logical-qa",
    "loops",
    "opencode",
    "orchestrator",
    "parsers-collectors",
    "process-management",
    "recovery",
    "runtime",
    "synchronization",
    "telemetry",
  ].map((page) => [`mechanisms/${page}`, "getting-started"] as const),
  ...["commands-reference", "env-vars-reference", "release-notes"].map(
    (page) => [`resources/${page}`, "getting-started"] as const
  ),
  ["concepts/:path*", "getting-started"],
  ["glossary/:path*", "getting-started"],
];

export function buildDocsRedirects(locales: readonly string[]): DocsRedirect[] {
  const localeSegment = `:locale(${locales.join("|")})`;
  return RETIRED_DOCS_PAGES.flatMap(([from, to]) => [
    { source: `/docs/${from}`, destination: `/docs/${to}`, permanent: true },
    {
      source: `/${localeSegment}/docs/${from}`,
      destination: `/:locale/docs/${to}`,
      permanent: true,
    },
  ]);
}
