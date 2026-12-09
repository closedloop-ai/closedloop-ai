import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

export const keys = () =>
  createEnv({
    emptyStringAsUndefined: true,
    server: {
      CONTACT_EMAIL_AWS_REGION: z.string().min(1).optional(),
      CONTACT_EMAIL_FROM: z.email().optional(),
      CONTACT_EMAIL_ROLE_ARN: z.string().startsWith("arn:aws").optional(),
    },
    runtimeEnv: {
      CONTACT_EMAIL_AWS_REGION: process.env.CONTACT_EMAIL_AWS_REGION,
      CONTACT_EMAIL_FROM: process.env.CONTACT_EMAIL_FROM,
      CONTACT_EMAIL_ROLE_ARN: process.env.CONTACT_EMAIL_ROLE_ARN,
    },
  });
