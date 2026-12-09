export const PenseroDeliveryItemType = {
  PullRequest: "pull_request",
  PullRequestReview: "pull_request_review",
  Messaging: "messaging",
  Ticket: "ticket",
  Other: "other",
} as const;
export type PenseroDeliveryItemType =
  (typeof PenseroDeliveryItemType)[keyof typeof PenseroDeliveryItemType];

export const PenseroDeliveryRole = {
  Creator: "creator",
  Reviewer: "reviewer",
  Assignee: "assignee",
  Other: "other",
} as const;
export type PenseroDeliveryRole =
  (typeof PenseroDeliveryRole)[keyof typeof PenseroDeliveryRole];

export const PenseroInteractionKind = {
  PullRequest: "pull_request",
  Ticket: "ticket",
} as const;
export type PenseroInteractionKind =
  (typeof PenseroInteractionKind)[keyof typeof PenseroInteractionKind];

export type PenseroInteractionRef = {
  readonly kind: PenseroInteractionKind;
  readonly id: string;
};

export type PenseroPullRequestRef = {
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
};

export type PenseroDeliveryPerson = {
  readonly providerPersonId: string;
  readonly name: string;
  readonly email: string;
  readonly rawEmail: string;
  readonly rawUsername: string;
};

export type PenseroDeliveryRow = {
  readonly itemId: string;
  readonly itemType: PenseroDeliveryItemType;
  readonly rawItemType: string;
  readonly role: PenseroDeliveryRole;
  readonly rawRole: string;
  readonly points: number;
  readonly deliveredOn: string;
  readonly title: string;
  readonly interaction: PenseroInteractionRef | null;
  readonly pullRequest: PenseroPullRequestRef | null;
  readonly person: PenseroDeliveryPerson;
};

export const PenseroDeliveryRejectionReason = {
  MalformedRow: "malformed_row",
  NonMeasurablePoints: "non_measurable_points",
  PointsOutOfDomain: "points_out_of_domain",
  MalformedDate: "malformed_date",
  BlankItemId: "blank_item_id",
  UnbridgeablePerson: "unbridgeable_person",
} as const;
export type PenseroDeliveryRejectionReason =
  (typeof PenseroDeliveryRejectionReason)[keyof typeof PenseroDeliveryRejectionReason];

export type PenseroDeliveryRejection = {
  readonly reason: PenseroDeliveryRejectionReason;
  readonly itemId: string | null;
};

export type PenseroDeliverySegment = {
  readonly startDate: string;
  readonly endDate: string;
  readonly rows: readonly PenseroDeliveryRow[];
  readonly rowsRejected: readonly PenseroDeliveryRejection[];
  readonly peopleSeen: number;
  readonly peopleRejected: number;
};
