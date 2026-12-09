import type { AnalysisBannerHelpLink } from "@repo/app/onboarding/components/onboarding-analysis-banner";
import { DEFAULT_DOCS_SITE_URL } from "../../shared/docs-help-contract";

export const STARTUP_STORE_RECOVERY_LINK_LABEL = "See recovery steps";

export const STARTUP_STORE_RECOVERY_DOCS_PAGE = "resources/troubleshooting";

export const STARTUP_STORE_RECOVERY_DOCS_HEADING =
  "session-library-needs-attention";

export const STARTUP_STORE_RECOVERY_HELP_LINK: AnalysisBannerHelpLink = {
  href: `${DEFAULT_DOCS_SITE_URL}/${STARTUP_STORE_RECOVERY_DOCS_PAGE}#${STARTUP_STORE_RECOVERY_DOCS_HEADING}`,
  label: STARTUP_STORE_RECOVERY_LINK_LABEL,
};
