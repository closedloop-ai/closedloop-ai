import type { DocumentType } from "./document.js";

export const ApproverRole = {
  Pm: "PM",
  Designer: "DESIGNER",
  TechLead: "TECH_LEAD",
  Engineer: "ENGINEER",
  Stakeholder: "STAKEHOLDER",
} as const;
export type ApproverRole = (typeof ApproverRole)[keyof typeof ApproverRole];
export const APPROVER_ROLE_OPTIONS = Object.values(ApproverRole);

export type User = {
  id: string;
  clerkId: string;
  organizationId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  avatarUrl: string | null;
  phoneNumber: string | null;
  role: ApproverRole;
  linearId: string | null;
  slackId: string | null;
  githubUsername: string | null;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type BasicUser = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  avatarUrl: string | null;
};

/** The shared label for a row without an assigned user. */
export const UNASSIGNED_ASSIGNEE_LABEL = "Unassigned" as const;

export type CreateUserInput = {
  clerkId: string;
  organizationId: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  avatarUrl?: string | null;
  phoneNumber?: string | null;
  role?: ApproverRole;
};

export type UpdateUserInput = {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  avatarUrl?: string | null;
  phoneNumber?: string | null;
  role?: ApproverRole;
  linearId?: string | null;
  slackId?: string | null;
  githubUsername?: string | null;
  active?: boolean;
};

export type UpdateUserProfileFromClerkInput = {
  email?: string;
  firstName?: string | null;
  lastName?: string | null;
  avatarUrl?: string | null;
  phoneNumber?: string | null;
};

export type ContributionDay = {
  date: string;
  count: number;
};

export type DocumentsByType = {
  type: DocumentType;
  count: number;
};

export type UserProfileHeadline = {
  totalDocuments: number;
  documentsByType: DocumentsByType[];
  totalComments: number;
  totalPRsLanded: number;
  totalLoops: number;
  avgConcurrency: number;
  totalTokensInput: number;
  totalTokensOutput: number;
  totalEstimatedCost: number;
};

export type UserContributionHeatmap = {
  contributionHeatmap: ContributionDay[];
};

export type UserProfileStats = UserProfileHeadline & UserContributionHeatmap;

export const MilestoneKind = {
  PrsLanded: "prs-landed",
  DocumentsCreated: "documents-created",
} as const;
export type MilestoneKind = (typeof MilestoneKind)[keyof typeof MilestoneKind];

export type UserMilestone = {
  kind: MilestoneKind;
  threshold: number;
  earnedAt: Date;
};

export type UserStreak = {
  currentDays: number;
  bestDays: number;
};

export type UserProfileStanding = {
  streak: UserStreak | null;
};

export type UserProfileMilestones = {
  milestones: UserMilestone[];
};
