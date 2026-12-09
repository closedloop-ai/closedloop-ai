export type AuthSnapshot = {
  isLoaded: boolean;
  userId: string | null;
  orgId: string | null;
  getToken: (options?: AuthTokenOptions) => Promise<string | null>;
};

export type AuthAdapter = {
  useAuthSnapshot: () => AuthSnapshot;
  useOrganizationIdentityResync?: () => (nextOrgSlug: string) => Promise<void>;
};

export type AuthTokenOptions = {
  forceRefresh?: boolean;
};
