import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

export const keys = () =>
  createEnv({
    emptyStringAsUndefined: true,
    server: {
      CSP_ENABLED: z.enum(["true", "false"]).optional(),
      CSP_REPORT_URI: z
        .string()
        .url()
        .refine(
          (url) => url.startsWith("https://"),
          "CSP_REPORT_URI must use HTTPS"
        )
        .optional(),
      CSP_EXTRA_IMG_SRC: cspExtraSourceList("CSP_EXTRA_IMG_SRC"),
      CSP_EXTRA_CONNECT_SRC: cspExtraSourceList("CSP_EXTRA_CONNECT_SRC"),
    },
    client: {},
    runtimeEnv: {
      CSP_ENABLED: process.env.CSP_ENABLED,
      CSP_REPORT_URI: process.env.CSP_REPORT_URI,
      CSP_EXTRA_IMG_SRC: process.env.CSP_EXTRA_IMG_SRC,
      CSP_EXTRA_CONNECT_SRC: process.env.CSP_EXTRA_CONNECT_SRC,
    },
  });

function cspExtraSourceList(name: string) {
  return z
    .string()
    .transform((value) => value.split(",").map((entry) => entry.trim()))
    .refine(
      (origins) => origins.every(isHttpsOrigin),
      `${name} must be a comma-separated list of https:// origins with no path`
    )
    .optional();
}

const HOSTNAME_CHARSET = /^[a-z0-9.-]+$/;

function isHttpsOrigin(candidate: string): boolean {
  if (!candidate.startsWith("https://")) {
    return false;
  }
  try {
    const url = new URL(candidate);
    return HOSTNAME_CHARSET.test(url.hostname) && url.origin === candidate;
  } catch {
    return false;
  }
}
