import {
  GitHubConnectAction,
  type GitHubConnectPromptAction,
} from "./github-connect-action";

export type GitHubConnectCopy = {
  ctaLabel: string;
  gatedMetricExplanation: string;
  deliveryBannerExplanation: string;
  listUnavailableExplanation: string;
  cardCtaLabel?: string;
  cardSupportingCopy?: string;
};

export const GITHUB_CONNECT_COPY: Record<
  GitHubConnectAction,
  GitHubConnectCopy
> = {
  [GitHubConnectAction.SignUp]: {
    ctaLabel: "Connect GitHub",
    gatedMetricExplanation: "Connect GitHub to light up this metric.",
    deliveryBannerExplanation:
      "Connect GitHub to populate delivery metrics from cloud data.",
    listUnavailableExplanation: "Connect GitHub to load your branches.",
    cardCtaLabel: "Connect to GitHub",
    cardSupportingCopy: "to see sessions tied to PRs.",
  },
  [GitHubConnectAction.Connect]: {
    ctaLabel: "Connect GitHub",
    gatedMetricExplanation: "Connect GitHub to light up this metric.",
    deliveryBannerExplanation:
      "Connect GitHub to populate delivery metrics from cloud data.",
    listUnavailableExplanation: "Connect GitHub to load your branches.",
    cardCtaLabel: "Connect to GitHub",
    cardSupportingCopy: "to see sessions tied to PRs.",
  },
  [GitHubConnectAction.Reconnect]: {
    ctaLabel: "Reconnect GitHub",
    gatedMetricExplanation: "Reconnect GitHub to light up this metric.",
    deliveryBannerExplanation:
      "Reconnect GitHub to populate delivery metrics from cloud data.",
    listUnavailableExplanation: "Reconnect GitHub to load your branches.",
  },
};

export type GitHubConnectPromptCopy = {
  eyebrow?: string;
  heading: string;
  body: string;
  ctaLabel: string;
  footnote: string;
};

export const GITHUB_CONNECT_PROMPT_COPY: Record<
  GitHubConnectPromptAction,
  GitHubConnectPromptCopy
> = {
  [GitHubConnectAction.Connect]: {
    eyebrow: "One more step · Required",
    heading: "Connect GitHub to finish setup",
    body: "Authorize Closedloop on GitHub so we can read your PR and repo activity through the GitHub API. Closedloop acts as you, and only reaches what you can already reach.",
    ctaLabel: "Continue with GitHub",
    footnote:
      "A per-user grant, no admin rights needed. Revocable anytime in GitHub.",
  },
  [GitHubConnectAction.Reconnect]: {
    heading: "Reconnect GitHub to restore your PR and repo activity",
    body: "Your GitHub authorization expired or was revoked, so Closedloop can no longer read your PR and repo activity. Authorize it again to restore them.",
    ctaLabel: "Continue with GitHub",
    footnote:
      "A per-user grant, no admin rights needed. Revocable anytime in GitHub.",
  },
};
