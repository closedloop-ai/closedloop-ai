import { GitHubProviderResultStatus } from "@repo/github";

export function statusRollup(state: string | null = "SUCCESS") {
  return {
    ok: true,
    state,
    checks: [],
    totalCount: 0,
    truncated: false,
  };
}

export function providerSuccess<T>(value: T) {
  return {
    status: GitHubProviderResultStatus.Success,
    value,
  };
}
