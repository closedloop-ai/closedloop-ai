export type DesktopIdentity = {
  userId: string;
  organizationId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  organizationName: string | null;
  organizationSlug?: string | null;
  sessionSyncPolicyEnabled?: boolean;
  sessionSyncPolicySupported?: boolean;
  organizationImageUrl?: string | null;
  userImageUrl?: string | null;
};
