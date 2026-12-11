import {
  GitHubDataConnectionSource,
  type GitHubDataConnectionStatus,
  GitHubOAuthRequiredReason,
} from "@repo/api/src/types/github";
import { GitHubInstallationStatus } from "@repo/database";
import { GITHUB_REPO_SCOPE } from "@/lib/github/github-connection-credential";

type GitHubDataConnectionDb = {
  gitHubInstallation: {
    findFirst: (args: {
      where: {
        organizationId: string;
        status: typeof GitHubInstallationStatus.ACTIVE;
      };
      select: { id: true };
    }) => Promise<{ id: string } | null>;
  };
  gitHubUserConnection: {
    findUnique: (args: {
      where: {
        organizationId_userId: {
          organizationId: string;
          userId: string;
        };
      };
      select: {
        revokedAt: true;
        scopes: true;
      };
    }) => Promise<GitHubDataConnectionUserGrant | null>;
  };
};

type GitHubDataConnectionUserGrant = {
  revokedAt: Date | null;
  scopes: string[];
};

type ResolveGitHubDataConnectionInput = {
  hasActiveInstallation?: boolean;
  organizationId: string;
  userId: string | null | undefined;
};

type UserGrantState =
  | typeof UserOAuthGrantState.Active
  | typeof UserOAuthGrantState.InsufficientScope
  | typeof UserOAuthGrantState.Missing
  | typeof UserOAuthGrantState.Revoked;

const UserOAuthGrantState = {
  Active: "active",
  InsufficientScope: "insufficient_scope",
  Missing: "missing",
  Revoked: "revoked",
} as const;

export async function resolveGitHubDataConnectionStatus(
  db: GitHubDataConnectionDb,
  input: ResolveGitHubDataConnectionInput
): Promise<GitHubDataConnectionStatus> {
  const [activeInstallation, userGrant] = await Promise.all([
    input.hasActiveInstallation === undefined
      ? db.gitHubInstallation.findFirst({
          where: {
            organizationId: input.organizationId,
            status: GitHubInstallationStatus.ACTIVE,
          },
          select: { id: true },
        })
      : Promise.resolve(null),
    input.userId
      ? db.gitHubUserConnection.findUnique({
          where: {
            organizationId_userId: {
              organizationId: input.organizationId,
              userId: input.userId,
            },
          },
          select: {
            revokedAt: true,
            scopes: true,
          },
        })
      : Promise.resolve(null),
  ]);

  return buildGitHubDataConnectionStatus({
    hasActiveInstallation:
      input.hasActiveInstallation ?? activeInstallation !== null,
    userGrant,
  });
}

function buildGitHubDataConnectionStatus({
  hasActiveInstallation,
  userGrant,
}: {
  hasActiveInstallation: boolean;
  userGrant: GitHubDataConnectionUserGrant | null;
}): GitHubDataConnectionStatus {
  const userGrantState = resolveUserGrantState(userGrant);
  const sources: GitHubDataConnectionStatus["sources"] = [];
  if (hasActiveInstallation) {
    sources.push(GitHubDataConnectionSource.GitHubApp);
  }
  if (userGrantState === UserOAuthGrantState.Active) {
    sources.push(GitHubDataConnectionSource.UserOAuth);
  }
  if (sources.length > 0) {
    return {
      connected: true,
      sources,
      oauthRequiredReasons: [],
    };
  }
  return {
    connected: false,
    sources,
    oauthRequiredReasons: [
      GitHubOAuthRequiredReason.NoAppInstallation,
      ...oauthReasonsForUserGrantState(userGrantState),
    ],
  };
}

function resolveUserGrantState(
  userGrant: GitHubDataConnectionUserGrant | null
): UserGrantState {
  if (!userGrant) {
    return UserOAuthGrantState.Missing;
  }
  if (userGrant.revokedAt !== null) {
    return UserOAuthGrantState.Revoked;
  }
  if (!userGrant.scopes.includes(GITHUB_REPO_SCOPE)) {
    return UserOAuthGrantState.InsufficientScope;
  }
  return UserOAuthGrantState.Active;
}

function oauthReasonsForUserGrantState(
  state: UserGrantState
): GitHubOAuthRequiredReason[] {
  switch (state) {
    case UserOAuthGrantState.Missing:
      return [GitHubOAuthRequiredReason.NoUserGrant];
    case UserOAuthGrantState.Revoked:
      return [GitHubOAuthRequiredReason.CredentialRevoked];
    case UserOAuthGrantState.InsufficientScope:
      return [GitHubOAuthRequiredReason.CredentialInsufficientScope];
    case UserOAuthGrantState.Active:
      return [];
    default:
      return exhaustiveUserGrantState(state);
  }
}

function exhaustiveUserGrantState(state: never): never {
  throw new Error(`Unhandled GitHub user grant state: ${state}`);
}
