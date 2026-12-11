import "server-only";

import { z } from "zod";
import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import { repoBranchSchema } from "@/lib/repo-validator-helpers";
import { personRequestShape } from "../person-request";
import { vibeEnvironmentHandler } from "../respond";
import { checkVibeEnvironmentPerson } from "../service";

export const maxDuration = 30;

const personRequestValidator = z.object({
  branch: repoBranchSchema,
  ...personRequestShape,
});

export const POST = withRequestCompleted(
  vibeEnvironmentHandler(
    {
      validator: personRequestValidator,
      unexpectedFailureMessage:
        "Failed to check the person for a vibe environment; see the api-stage logs for this request",
    },
    (body) =>
      checkVibeEnvironmentPerson(body.branch, {
        personEmail: body.personEmail,
        ...(body.clerkOrgId === undefined
          ? {}
          : { clerkOrgId: body.clerkOrgId }),
      })
  )
);
