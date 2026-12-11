export const FeedItemKind = {
  Activity: "activity",
} as const;
export type FeedItemKind = (typeof FeedItemKind)[keyof typeof FeedItemKind];

export type FeedItem = {
  id: string;
  kind: FeedItemKind;
  sourceId: string;
  createdAt: Date;
};
