import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { templatesDormantResponse } from "../dormant";

export const POST = withAnyAuth<{ message: string }, "/templates/seed">(() =>
  Promise.resolve(templatesDormantResponse())
);
