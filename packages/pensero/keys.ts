import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";
import { isSecureOrLoopbackHttpUrl } from "./credential";

export const keys = () =>
  createEnv({
    emptyStringAsUndefined: true,
    server: {
      PENSERO_API_TOKEN: z.string().min(1).optional(),
      PENSERO_API_BASE_URL: z
        .string()
        .url()
        .refine(isSecureOrLoopbackHttpUrl, {
          message:
            "PENSERO_API_BASE_URL must use https:// (http:// is allowed only for loopback hosts), so the secret-bearing Authorization header is never sent in cleartext.",
        })
        .optional(),
    },
    runtimeEnv: {
      PENSERO_API_TOKEN: process.env.PENSERO_API_TOKEN,
      PENSERO_API_BASE_URL: process.env.PENSERO_API_BASE_URL,
    },
  });
