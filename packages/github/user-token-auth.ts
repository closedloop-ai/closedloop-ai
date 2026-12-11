import "server-only";
import { Octokit } from "@octokit/rest";
import { boundedFetch } from "./bounded-fetch";

export type { Octokit } from "@octokit/rest";

export type UserTokenOctokitOptions = {
  fetch?: typeof fetch;
};

export function getUserTokenOctokit(
  userAccessToken: string,
  options?: UserTokenOctokitOptions
): Octokit {
  return new Octokit({
    auth: userAccessToken,
    request: { fetch: options?.fetch ?? boundedFetch },
  });
}
