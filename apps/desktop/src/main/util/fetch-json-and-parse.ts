import type { z } from "zod";
import { desktopClientAttributionHeaders } from "./desktop-client-attribution-provider.js";

export type FetchJsonAndParseOptions<Sentinel> = {
  apiOrigin: string;
  token: string | null;
  unwrap: (body: unknown) => unknown;
  sentinel: Sentinel;
  headers?: Record<string, string>;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

export async function fetchJsonAndParse<Schema extends z.ZodTypeAny, Sentinel>(
  path: string,
  schema: Schema,
  options: FetchJsonAndParseOptions<Sentinel>
): Promise<z.infer<Schema> | Sentinel> {
  const { sentinel } = options;

  let url: URL;
  try {
    url = new URL(path, options.apiOrigin);
  } catch {
    return sentinel;
  }

  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(url, {
      method: "GET",
      headers: {
        ...desktopClientAttributionHeaders(),
        ...options.headers,
        ...(options.token === null
          ? {}
          : { Authorization: `Bearer ${options.token}` }),
      },
      signal:
        options.timeoutMs === undefined
          ? undefined
          : AbortSignal.timeout(options.timeoutMs),
    });
  } catch {
    return sentinel;
  }

  if (!response.ok) {
    return sentinel;
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return sentinel;
  }

  const parsed = schema.safeParse(options.unwrap(body));
  return parsed.success ? parsed.data : sentinel;
}
