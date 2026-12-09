import { GitHubCredentialKind } from "@repo/api/src/types/github";
import type {
  GitHubFetchCredentialType,
  GitHubFetchMechanism,
  GitHubFetchTrigger,
  GitHubSyncResultReason,
} from "@repo/api/src/types/github-read-model";
import {
  GitHubFetchCredentialType as GitHubFetchCredentialTypeValue,
  GitHubFetchMechanism as GitHubFetchMechanismValue,
  GitHubFetchTrigger as GitHubFetchTriggerValue,
  GitHubSyncResultReason as GitHubSyncResultReasonValue,
} from "@repo/api/src/types/github-read-model";

export type GitHubFetchProvenance = {
  credentialType: GitHubFetchCredentialType;
  credentialOwnerId?: string | null;
  mechanism: GitHubFetchMechanism;
  trigger: GitHubFetchTrigger;
  observedAt?: Date;
  resultReason: GitHubSyncResultReason;
};

export function githubAppWebhookFetchProvenance(
  observedAt = new Date()
): GitHubFetchProvenance {
  return {
    credentialType: GitHubFetchCredentialTypeValue.GitHubApp,
    mechanism: GitHubFetchMechanismValue.Webhook,
    trigger: GitHubFetchTriggerValue.Webhook,
    observedAt,
    resultReason: GitHubSyncResultReasonValue.Success,
  };
}

export function backfillFetchProvenance({
  credentialType = GitHubFetchCredentialTypeValue.GitHubApp,
  credentialOwnerId = null,
  observedAt = new Date(),
}: {
  credentialType?: GitHubFetchCredentialType;
  credentialOwnerId?: string | null;
  observedAt?: Date;
} = {}): GitHubFetchProvenance {
  return {
    credentialType,
    ...(credentialOwnerId ? { credentialOwnerId } : {}),
    mechanism: GitHubFetchMechanismValue.Backfill,
    trigger: GitHubFetchTriggerValue.Backfill,
    observedAt,
    resultReason: GitHubSyncResultReasonValue.Success,
  };
}

export function graphqlFetchProvenance({
  credentialType = GitHubFetchCredentialTypeValue.GitHubApp,
  credentialOwnerId = null,
  observedAt = new Date(),
  resultReason = GitHubSyncResultReasonValue.Success,
  trigger,
}: {
  credentialType?: GitHubFetchCredentialType;
  credentialOwnerId?: string | null;
  observedAt?: Date;
  resultReason?: GitHubSyncResultReason;
  trigger: GitHubFetchTrigger;
}): GitHubFetchProvenance {
  return {
    credentialType,
    ...(credentialOwnerId ? { credentialOwnerId } : {}),
    mechanism: GitHubFetchMechanismValue.Graphql,
    trigger,
    observedAt,
    resultReason,
  };
}

export function githubAppRestFetchProvenance({
  observedAt = new Date(),
  resultReason = GitHubSyncResultReasonValue.Success,
  trigger = GitHubFetchTriggerValue.SurfaceOpen,
}: {
  observedAt?: Date;
  resultReason?: GitHubSyncResultReason;
  trigger?: GitHubFetchTrigger;
} = {}): GitHubFetchProvenance {
  return {
    credentialType: GitHubFetchCredentialTypeValue.GitHubApp,
    mechanism: GitHubFetchMechanismValue.Rest,
    trigger,
    observedAt,
    resultReason,
  };
}

export function userOAuthRestFetchProvenance({
  credentialOwnerId,
  observedAt = new Date(),
  resultReason = GitHubSyncResultReasonValue.Success,
  trigger = GitHubFetchTriggerValue.UserAction,
}: {
  credentialOwnerId: string;
  observedAt?: Date;
  resultReason?: GitHubSyncResultReason;
  trigger?: GitHubFetchTrigger;
}): GitHubFetchProvenance {
  return {
    credentialType: GitHubFetchCredentialTypeValue.UserOAuth,
    credentialOwnerId,
    mechanism: GitHubFetchMechanismValue.Rest,
    trigger,
    observedAt,
    resultReason,
  };
}

export function desktopSyncFetchProvenance(
  observedAt = new Date()
): GitHubFetchProvenance {
  return {
    credentialType: GitHubFetchCredentialTypeValue.DesktopSync,
    mechanism: GitHubFetchMechanismValue.DesktopSync,
    trigger: GitHubFetchTriggerValue.DesktopSync,
    observedAt,
    resultReason: GitHubSyncResultReasonValue.Success,
  };
}

export function isGitHubAppFetchMechanism(
  mechanism: string | null | undefined
): boolean {
  return (
    mechanism === GitHubFetchMechanismValue.Webhook ||
    mechanism === GitHubFetchMechanismValue.Backfill ||
    mechanism === GitHubFetchMechanismValue.Graphql ||
    mechanism === GitHubFetchMechanismValue.Rest
  );
}

export function gitHubFetchProvenanceData(
  provenance: GitHubFetchProvenance | null | undefined
) {
  if (!provenance) {
    return {};
  }
  return {
    fetchCredentialType: provenance.credentialType,
    fetchCredentialOwnerId: provenance.credentialOwnerId ?? null,
    fetchMechanism: provenance.mechanism,
    fetchTrigger: provenance.trigger,
    fetchObservedAt: provenance.observedAt ?? new Date(),
    fetchResultReason: provenance.resultReason,
  };
}

const FETCH_CREDENTIAL_TYPE_BY_KIND: Record<
  GitHubCredentialKind,
  GitHubFetchCredentialType
> = {
  [GitHubCredentialKind.Installation]: GitHubFetchCredentialTypeValue.GitHubApp,
  [GitHubCredentialKind.OauthUser]: GitHubFetchCredentialTypeValue.UserOAuth,
  [GitHubCredentialKind.GithubAppUser]:
    GitHubFetchCredentialTypeValue.UserOAuth,
  [GitHubCredentialKind.None]: GitHubFetchCredentialTypeValue.Unauthenticated,
};

export function fetchCredentialTypeFromKind(
  kind: GitHubCredentialKind
): GitHubFetchCredentialType {
  return FETCH_CREDENTIAL_TYPE_BY_KIND[kind];
}
