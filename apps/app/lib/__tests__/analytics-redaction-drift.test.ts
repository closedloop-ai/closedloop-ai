import { SENSITIVE_QUERY_PARAMS } from "@repo/analytics/sensitive-query-params";
import { describe, expect, it } from "vitest";
import { GITHUB_CONNECT_REDIRECT_PARAM } from "../github-connect-redirect";

describe("analytics redaction of the signed-out redirect target", () => {
  it("masks whatever the connect deep link names its redirect param", () => {
    expect(SENSITIVE_QUERY_PARAMS).toContain(GITHUB_CONNECT_REDIRECT_PARAM);
  });
});
