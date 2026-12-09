export const ShareAudience = {
  OnlyMe: "only-me",
  Organization: "organization",
} as const;
export type ShareAudience = (typeof ShareAudience)[keyof typeof ShareAudience];
