import type {
  AgentsInsightsResponse,
  DeliveryInsightsResponse,
  InsightsGitHubProvenance,
  UtilizationInsightsResponse,
} from "@repo/api/src/types/insights";

type InsightsResponse =
  | AgentsInsightsResponse
  | DeliveryInsightsResponse
  | UtilizationInsightsResponse;

export function getSectionGitHubProvenance(
  section: InsightsResponse | undefined
): InsightsGitHubProvenance | undefined {
  if (!(section && "githubProvenance" in section)) {
    return undefined;
  }

  return section.githubProvenance;
}
