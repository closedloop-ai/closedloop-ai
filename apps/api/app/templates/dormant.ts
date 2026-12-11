import { notFoundResponse } from "@/lib/route-utils";

export function templatesDormantResponse() {
  return notFoundResponse("Template");
}
