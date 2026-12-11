export const DesktopDeviceSessionStatus = {
  Pending: "pending",
  Approved: "approved",
  Denied: "denied",
  Expired: "expired",
} as const;
export type DesktopDeviceSessionStatus =
  (typeof DesktopDeviceSessionStatus)[keyof typeof DesktopDeviceSessionStatus];

export type OnboardingState = {
  wizardCompletedAt: string | null;
  wizardCompletedBy: string | null;
  checklistDismissedAt: string | null;
  createdTeamId: string | null;
  createdProjectId: string | null;
  invitesSentAt: string | null;
};

export type OnboardingStatus = {
  wizardCompleted: boolean;
  checklistDismissed: boolean;
  checklist: OnboardingChecklistItem[];
};

export const ChecklistItemId = {
  CreateTeam: "CREATE_TEAM",
  CreateProject: "CREATE_PROJECT",
  DownloadDesktop: "DOWNLOAD_DESKTOP",
  ConnectGitHub: "CONNECT_GITHUB",
  ConnectGoogle: "CONNECT_GOOGLE",
  InviteMembers: "INVITE_MEMBERS",
} as const;
export type ChecklistItemId =
  (typeof ChecklistItemId)[keyof typeof ChecklistItemId];

export type OnboardingChecklistItem = {
  id: ChecklistItemId;
  label: string;
  description: string;
  completed: boolean;
  href?: string;
  external?: boolean;
};

export const OrgInviteRole = {
  Admin: "org:admin",
  Member: "org:member",
} as const;
export type OrgInviteRole = (typeof OrgInviteRole)[keyof typeof OrgInviteRole];

export type InviteMembersInput = {
  emailAddresses: string[];
  role?: OrgInviteRole;
};

export type InviteMemberResult = {
  email: string;
  invitationId?: string;
  status: InviteMemberStatus;
  reason?: string;
};

export type InviteMembersResponse = {
  invited: number;
  results: InviteMemberResult[];
};

export const InviteMemberStatus = {
  Invited: "invited",
  AlreadyMember: "already_member",
  Failed: "failed",
} as const;
export type InviteMemberStatus =
  (typeof InviteMemberStatus)[keyof typeof InviteMemberStatus];
