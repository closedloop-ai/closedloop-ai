import type { Document } from "@repo/api/src/types/document";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { templatesDormantResponse } from "../dormant";

export const GET = withAnyAuth<Document, "/templates/[type]">(() =>
  Promise.resolve(templatesDormantResponse())
);
