import "server-only";

import { log } from "@repo/observability/log";
import { get } from "@vercel/edge-config";
import { z } from "zod";

const deploymentUidSchema = z.string().min(1);

let memoizedDeploymentPin: string | null = null;

export async function resolveApiDeploymentPin(): Promise<string | null> {
  if (memoizedDeploymentPin) {
    return memoizedDeploymentPin;
  }

  const sha = process.env.VERCEL_GIT_COMMIT_SHA?.trim();
  if (!sha) {
    return null;
  }

  if (!process.env.EDGE_CONFIG) {
    return null;
  }

  try {
    const parsed = deploymentUidSchema.safeParse(await get(sha));
    if (!parsed.success) {
      return null;
    }
    memoizedDeploymentPin = parsed.data;
    return parsed.data;
  } catch (error) {
    log.warn(
      "Edge Config deployment-pin lookup failed; falling back to no-pin",
      {
        error: error instanceof Error ? error.message : String(error),
      }
    );
    return null;
  }
}
