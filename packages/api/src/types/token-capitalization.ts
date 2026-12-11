export type TokenCapitalizationUsageRow = {
  id: string;
  sessionId: string;
  sessionName: string | null;
  actorId: string | null;
  actorName: string | null;
  repositoryFullName: string | null;
  harness: string | null;
  model: string;
  phase: string | null;
  projectId: string | null;
  firstEventAt: string;
  lastEventAt: string;
  eventCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCostUsd: number | null;
};

export type TokenCapitalizationProject = {
  id: string;
  name: string;
  teamName: string | null;
};

export type TokenCapitalizationArtifact = {
  id: string;
  kind: string;
  slug: string | null;
  title: string;
};

export type TokenCapitalizationSessionArtifact = {
  sessionId: string;
  artifactId: string;
  provenTokens: number;
  estimatedTokens: number;
  lastAllocatedAt: string;
};

export type TokenCapitalizationReportResponse = {
  windowStart: string;
  windowEnd: string;
  asOf: string;
  usage: TokenCapitalizationUsageRow[];
  projects: TokenCapitalizationProject[];
  artifacts: TokenCapitalizationArtifact[];
  sessionArtifacts: TokenCapitalizationSessionArtifact[];
};
