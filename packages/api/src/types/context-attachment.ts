export type GDriveContextImportResult = {
  docId: string;
  artifactId?: string;
  error?: string;
};

export type ImportGDriveContextResponse = {
  results: GDriveContextImportResult[];
};
