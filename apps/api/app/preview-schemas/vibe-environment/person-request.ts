import { z } from "zod";

const CLERK_ORG_ID = /^org_[A-Za-z0-9]{1,100}$/;

export const personRequestShape = {
  personEmail: z.email().max(320),
  clerkOrgId: z.string().regex(CLERK_ORG_ID).optional(),
};
