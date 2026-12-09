export type PullRequestRatingResponse = {
  id: string;
  userId: string;
  score: number;
  comment: string;
  createdAt: Date;
  updatedAt: Date;
};

export type PullRequestRatingSummary = {
  userRating: PullRequestRatingResponse | null;
  average: number;
  count: number;
};
