import { describe, expect, it } from "vitest";
import { POST } from "../route";

const URL = "http://localhost:3002/collaboration/auth";

describe("POST /collaboration/auth (PRD-837 decisions 4/5 410 stub)", () => {
  it.each([
    [
      "a room body",
      new Request(URL, {
        method: "POST",
        headers: {
          authorization: "Bearer sk_live_stub",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ room: "org-1:artifact:DOC-1" }),
      }),
    ],
    ["no body and no credentials", new Request(URL, { method: "POST" })],
    [
      "a malformed body",
      new Request(URL, { method: "POST", body: "not json" }),
    ],
  ])("answers 410 Gone with no token for %s", async (_label, request) => {
    const response = await POST(request);

    expect(response.status).toBe(410);
    expect(await response.text()).toBe("");
  });
});
