export type GoogleIntegrationStatus = {
  connected: boolean;
  email: string | null;
};

export type ConnectGoogleResponse = {
  connected: true;
  email: string | null;
};

export type ImportGoogleDocsInput = {
  folderId: string;
  projectId: string;
};

export type ImportGoogleDocsResponse = {
  importedCount: number;
  totalDocsInFolder: number;
  artifacts: Array<{
    id: string;
    slug: string;
    title: string;
  }>;
  failures: Array<{
    docId: string;
    docTitle: string;
    error: string;
  }>;
};

export type GoogleDisconnectResponse = {
  disconnected: true;
};
