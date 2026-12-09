export const PullRequestLaneDeferral = {
  AwaitingDesktopDelivery: "awaiting_desktop_delivery",
  AwaitingRepositoryRead: "awaiting_repository_read",
} as const;
export type PullRequestLaneDeferral =
  (typeof PullRequestLaneDeferral)[keyof typeof PullRequestLaneDeferral];

export type SessionPullRequestLaneDeferralMap = Map<
  string,
  PullRequestLaneDeferral
>;

const PULL_REQUEST_LANE_DEFERRAL_AWAITS_REPOSITORY_READ: Record<
  PullRequestLaneDeferral,
  boolean
> = {
  [PullRequestLaneDeferral.AwaitingDesktopDelivery]: false,
  [PullRequestLaneDeferral.AwaitingRepositoryRead]: true,
};

export function pullRequestLaneDeferralAwaitsRepositoryRead(
  deferral: PullRequestLaneDeferral
): boolean {
  return PULL_REQUEST_LANE_DEFERRAL_AWAITS_REPOSITORY_READ[deferral];
}
