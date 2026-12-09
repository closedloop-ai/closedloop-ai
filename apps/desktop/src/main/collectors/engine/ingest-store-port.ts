export type IngestStoreSnapshot = {
  version: number;
  entries: Record<string, unknown>;
};

export type IngestStorePort = {
  readonly hydrated: IngestStoreSnapshot | null;
  save(snapshot: IngestStoreSnapshot): Promise<boolean>;
};

export type IngestStoreProvider = {
  catchupCache(cacheName: string): IngestStorePort;
  parseQuarantine(cacheName: string): IngestStorePort;
  codexLinkage(): IngestStorePort;
};
