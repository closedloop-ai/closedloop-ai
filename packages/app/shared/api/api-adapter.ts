import type { ApiRequestOptions } from "./api-timeout";

export type ApiAdapter = {
  resolveApiOrigin: () => string;
  fetch?: ApiTransportFetch;
  honorsAbortSignal?: boolean;
  deploymentId?: string | null;
};

export type ApiTransportFetch = (
  input: RequestInfo | URL,
  init?: ApiRequestOptions
) => Promise<Response>;
