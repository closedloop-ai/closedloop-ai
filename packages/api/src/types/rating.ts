export type SubmitRatingRequest = {
  score: number;
  comment?: string;
};

export type DocumentRatingResponse = {
  id: string;
  userId: string;
  score: number;
  comment?: string;
  documentVersion: number;
  createdAt: Date;
  updatedAt: Date;
};

export type DocumentRatingSummary = {
  average: number;
  count: number;
  userRating: DocumentRatingResponse | null;
};
