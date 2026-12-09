export type LinearTeam = {
  id: string;
  name: string;
  key: string;
};

export type LinearIntegrationStatus = {
  connected: boolean;
  organizationName?: string;
  defaultTeamId?: string;
  teams?: LinearTeam[];
};

export type ExportedLinearIssue = {
  linearId: string;
  identifier: string;
  url: string;
  title: string;
};

export type ExportToLinearResult = {
  success: boolean;
  issuesCreated: number;
  issues: ExportedLinearIssue[];
};

export type LinearOAuthUrlResponse = {
  url: string;
};

export type LinearDisconnectResponse = {
  disconnected: true;
};

export type ConnectLinearResponse = {
  connected: true;
  organizationName: string;
};
