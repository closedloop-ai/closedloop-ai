import { SettingsPanelIntent } from "@repo/api/src/types/settings-panel";
import { describe, expect, it } from "vitest";
import {
  CLERK_ORGANIZATION_MEMBERS_PATH,
  MEMBERS_EMBED_START_PATH_BY_INTENT,
  resolveMembersEmbedStartHash,
} from "../members-embed-start-view";

const CLERK_MEMBERS_ROUTE_LITERAL = "/organization-members";

describe("resolveMembersEmbedStartHash", () => {
  it("seeds the members view from an empty fragment", () => {
    expect(resolveMembersEmbedStartHash("", SettingsPanelIntent.View)).toBe(
      `#${CLERK_MEMBERS_ROUTE_LITERAL}`
    );
  });

  it("names the route Clerk actually serves the members page on", () => {
    expect(CLERK_ORGANIZATION_MEMBERS_PATH).toBe(CLERK_MEMBERS_ROUTE_LITERAL);
  });

  it("still seeds the members view for the invite intent", () => {
    expect(resolveMembersEmbedStartHash("", SettingsPanelIntent.Invite)).toBe(
      `#${CLERK_MEMBERS_ROUTE_LITERAL}`
    );
  });

  it("writes nothing once the fragment is already Clerk's own route", () => {
    expect(
      resolveMembersEmbedStartHash(
        "#/organization-billing",
        SettingsPanelIntent.View
      )
    ).toBeNull();
    expect(
      resolveMembersEmbedStartHash(
        "#/organization-billing",
        SettingsPanelIntent.Invite
      )
    ).toBeNull();
  });

  it("seeds over a fragment that is not Clerk's, such as a bare anchor", () => {
    expect(
      resolveMembersEmbedStartHash("#members", SettingsPanelIntent.View)
    ).toBe(`#${CLERK_ORGANIZATION_MEMBERS_PATH}`);
  });
});

describe("MEMBERS_EMBED_START_PATH_BY_INTENT", () => {
  it("covers every intent, so a new one cannot fall through silently", () => {
    for (const intent of Object.values(SettingsPanelIntent)) {
      expect(MEMBERS_EMBED_START_PATH_BY_INTENT[intent]).toBe(
        CLERK_ORGANIZATION_MEMBERS_PATH
      );
    }
  });
});
