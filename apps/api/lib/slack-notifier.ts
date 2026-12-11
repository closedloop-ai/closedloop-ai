import type { CategoryCounters } from "@repo/database/scripts/cleanup-preview-schemas-lib";
import { log } from "@repo/observability/log";
import { z } from "zod";
import { env } from "@/env";

const SLACK_CHANNEL_ID = "C0EXAMPLE00";
const SLACK_API_URL = "https://slack.com/api/chat.postMessage";
export const SLACK_REQUEST_TIMEOUT_MS = 10_000;
const RETRY_DELAY_MS = 1000;
const RETRY_AFTER_SECONDS = /^\d+$/;

const RETRYABLE_SLACK_API_ERRORS: ReadonlySet<string> = new Set([
  "ratelimited",
  "service_unavailable",
  "fatal_error",
  "internal_error",
]);

export type NotifySlackOpts = {
  route: string;
  message: string;
  counters?: CategoryCounters;
  correlationId: string;
  title?: string;
};

const UNIDENTIFIED_ROUTE_TITLE = "Scheduled job failure";

const slackApiResponseSchema = z.object({
  ok: z.boolean(),
  ts: z.string().optional(),
  channel: z.string().optional(),
  error: z.string().optional(),
});

type SlackApiResponse = z.infer<typeof slackApiResponseSchema>;

type PostToSlackResult = SlackApiResponse & {
  retryable?: boolean;
  retryAfterMs?: number;
};

export function buildAlertText(opts: NotifySlackOpts): string {
  const { route, message, counters, correlationId, title } = opts;

  const lines: string[] = [
    `*${title ?? deriveAlertTitle(route)}* — route: \`${route}\``,
    message,
  ];

  if (counters) {
    const categoryKeys = [
      "ttl-expired",
      "orphan",
      "orphan-branch",
      "pr-closed",
    ] as const;

    const erroredCategories: string[] = [];
    for (const key of categoryKeys) {
      const bucket = counters[key];
      if (bucket.errored > 0) {
        erroredCategories.push(`errored=${bucket.errored} in ${key}`);
      }
    }

    if (counters.registryReadErrored > 0) {
      erroredCategories.push(
        `errored=${counters.registryReadErrored} in registry-read`
      );
    }

    if (erroredCategories.length > 0) {
      lines.push(`*Errors:* ${erroredCategories.join(", ")}`);
    }
  }

  lines.push(`*Correlation:* ${correlationId}`);

  return lines.join("\n");
}

export function buildCorrelationId(): string {
  const deploymentId = process.env.VERCEL_DEPLOYMENT_ID;
  const commitSha = process.env.VERCEL_GIT_COMMIT_SHA;

  if (deploymentId) {
    const sha = commitSha ? ` sha=${commitSha.slice(0, 8)}` : "";
    return `deployment=${deploymentId}${sha}`;
  }

  if (commitSha) {
    return `sha=${commitSha.slice(0, 8)}`;
  }

  return `ts=${new Date().toISOString()}`;
}

export function postToSlack(
  botToken: string,
  text: string,
  fetchImpl: typeof fetch = fetch
): Promise<PostToSlackResult> {
  return postToSlackChannel(botToken, SLACK_CHANNEL_ID, text, fetchImpl);
}

export async function postToSlackChannel(
  botToken: string,
  channel: string,
  text: string,
  fetchImpl: typeof fetch = fetch
): Promise<PostToSlackResult> {
  try {
    const response = await fetchImpl(SLACK_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${botToken}`,
        "Content-Type": "application/json; charset=utf-8",
      },
      body: JSON.stringify({ channel, text }),
      signal: AbortSignal.timeout(SLACK_REQUEST_TIMEOUT_MS),
    });

    if (response.status === 429 || response.status >= 500) {
      const retryAfter = response.headers.get("retry-after")?.trim() ?? "";
      return {
        ok: false,
        error: `http_${response.status}`,
        retryable: true,
        ...(RETRY_AFTER_SECONDS.test(retryAfter)
          ? { retryAfterMs: Number(retryAfter) * 1000 }
          : {}),
      };
    }

    const parsed = slackApiResponseSchema.safeParse(await response.json());
    if (!parsed.success) {
      return { ok: false, error: "invalid_slack_response" };
    }

    const retryable =
      parsed.data.error !== undefined &&
      RETRYABLE_SLACK_API_ERRORS.has(parsed.data.error);
    return { ...parsed.data, retryable };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function postToSlackChannelWithRetry(
  botToken: string,
  channel: string,
  text: string,
  mustEndByMs: number,
  fetchImpl: typeof fetch = fetch
): Promise<PostToSlackResult> {
  const first = await postToSlackChannel(botToken, channel, text, fetchImpl);
  if (first.ok || !first.retryable) {
    return first;
  }
  const waitMs = first.retryAfterMs ?? RETRY_DELAY_MS;
  if (Date.now() + waitMs + SLACK_REQUEST_TIMEOUT_MS > mustEndByMs) {
    return first;
  }
  await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
  return await postToSlackChannel(botToken, channel, text, fetchImpl);
}

export async function notifySlack(opts: NotifySlackOpts): Promise<void> {
  const botToken = env.SLACK_BOT_TOKEN;

  if (!botToken) {
    log.warn("notifySlack: SLACK_BOT_TOKEN is not set — skipping Slack alert", {
      route: opts.route,
    });
    return;
  }

  const text = buildAlertText(opts);

  let result = await postToSlack(botToken, text);

  if (!result.ok && result.retryable) {
    await new Promise<void>((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    result = await postToSlack(botToken, text);
  }

  if (!result.ok) {
    log.error("notifySlack: Slack chat.postMessage failed", {
      route: opts.route,
      slackError: result.error ?? "unknown",
    });
  }
}

export function deriveAlertTitle(route: string): string {
  const [job = ""] = route.split(":");
  const words = job.trim().split("-").filter(Boolean).join(" ");
  if (words.length === 0) {
    return UNIDENTIFIED_ROUTE_TITLE;
  }
  return `${words.charAt(0).toUpperCase()}${words.slice(1)} failure`;
}
