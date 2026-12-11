// gardener-support: test and story data, not shipped
import { branchTraceResultSchema } from "@repo/api/src/types/branch-trace";
import type { DocumentSessionsResponse } from "@repo/api/src/types/document-sessions";
import snapshot from "./prd-830-sessions.snapshot.json";

/**
 * ISS-14403: PRD-830 ("Inbox V2"), the document ISS-13958 was filed about, as
 * its Sessions tab read it from production on 2026-11-18: all 19 related
 * sessions with their harnesses, times, tokens and whole-session costs. The
 * owners are fictional people and the session titles and trace text are
 * placeholder copy of the same length (marisolashgrove review, #10235: the
 * stories need the shape, not colleagues' words). The org reads without
 * attribution, so `attributedCostUsd` is what the service sends then: the
 * contributing sessions' whole cost (ISS-13958).
 *
 * Contributing, from PRD-830's own history rather than the server, which named
 * none on 2026-11-18:
 * - SES-101338 created PRD-830 and saved versions 1-14 (2026-11-10 03:26-04:49Z).
 * - SES-101424 saved versions 15-17 (2026-11-11 03:14-03:48Z).
 * - SES-101387 is the Codex review whose comments ISS-13958 names.
 */
export const PRD_830_CONTRIBUTING_SESSION_IDS = [
  "01a1c22e-095c-7086-a056-81ac540ae09a",
  "01a1c87e-9737-757d-894e-c00f6b3c5308",
  "01a1c61a-2ba7-70ff-9c0e-88f1f59c0653",
];

export const prd830SessionsResponse: DocumentSessionsResponse = {
  detail: snapshot.detail,
  trace: branchTraceResultSchema.parse(snapshot.trace),
  contributingSessionIds: PRD_830_CONTRIBUTING_SESSION_IDS,
};
