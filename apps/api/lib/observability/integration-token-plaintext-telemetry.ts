export const IntegrationTokenOwner = {
  Google: "google",
  Linear: "linear",
  Slack: "slack",
} as const;
export type IntegrationTokenOwner =
  (typeof IntegrationTokenOwner)[keyof typeof IntegrationTokenOwner];
