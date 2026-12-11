import { describe, expect, it } from "vitest";
import {
  agentBreadcrumbLabel,
  detailHeaderSubtitle,
  normalizeAgentSlug,
} from "../agent-slug-label";

describe("agentBreadcrumbLabel (FEA-3977)", () => {
  it("shows the identity key, not the internal `kind::` prefix", () => {
    expect(agentBreadcrumbLabel("tool::_add_comment_to_issue")).toBe(
      "_add_comment_to_issue"
    );
    expect(agentBreadcrumbLabel("subagent::my-agent")).toBe("my-agent");
  });

  it("never renders our internal `kind::` identity in the crumb", () => {
    expect(agentBreadcrumbLabel("tool::read")).not.toContain("::");
  });

  it("leaves a key that legitimately contains a `%` untouched (no decode)", () => {
    expect(agentBreadcrumbLabel("tool::load%20test")).toBe("load%20test");
  });

  it("falls back to the whole slug when there is no `::` separator", () => {
    expect(agentBreadcrumbLabel("plain-name")).toBe("plain-name");
  });

  const HASH_SLUG = `tool::${"a".repeat(64)}`;

  it("never renders the 64-hex content-hash digest as the crumb", () => {
    const label = agentBreadcrumbLabel(HASH_SLUG);
    expect(label).not.toContain("a".repeat(64));
    expect(label).toBe("Agent");
  });

  it("prefers the resolved component name over the content-hash digest", () => {
    expect(agentBreadcrumbLabel(HASH_SLUG, "My Reviewer")).toBe("My Reviewer");
  });

  it("prefers the resolved name for a legacy name-level slug too", () => {
    expect(agentBreadcrumbLabel("tool::read", "Read File")).toBe("Read File");
  });

  it("ignores a blank resolved name and keeps the legacy key suffix", () => {
    expect(agentBreadcrumbLabel("tool::read", "   ")).toBe("read");
  });

  describe("percent-encoded slug (ISS-4776)", () => {
    const ENCODED_SLUG = "command%3A%3A%2F%2Fcl-ci-babysit";

    it("decodes the mangled slug and shows the identity key, no percent-encoding", () => {
      const label = agentBreadcrumbLabel(ENCODED_SLUG);
      expect(label).toBe("//cl-ci-babysit");
      expect(label).not.toContain("%3A");
      expect(label).not.toContain("%2F");
      expect(label).not.toContain("::");
    });

    it("prefers the resolved component name over the mangled slug", () => {
      const label = agentBreadcrumbLabel(ENCODED_SLUG, "/cl-ci-babysit");
      expect(label).toBe("/cl-ci-babysit");
      expect(label).not.toContain("%3A");
      expect(label).not.toContain("%2F");
    });

    it("decodes an encoded content-hash slug to the neutral fallback, not the digest", () => {
      const label = agentBreadcrumbLabel(`tool%3A%3A${"a".repeat(64)}`);
      expect(label).toBe("Agent");
      expect(label).not.toContain("%3A");
    });

    it("leaves a legitimate literal `%` key untouched (only the separator is repaired)", () => {
      expect(agentBreadcrumbLabel("tool::load%20test")).toBe("load%20test");
    });

    it("falls back to the raw slug when a malformed percent sequence cannot decode", () => {
      expect(agentBreadcrumbLabel("plain%name")).toBe("plain%name");
    });
  });
});

describe("detailHeaderSubtitle (FEA-3978)", () => {
  it("uses the path when it differs from the name", () => {
    expect(
      detailHeaderSubtitle({
        name: "My Agent",
        path: ".claude/agents/my-agent.md",
        slug: "subagent::my-agent",
      })
    ).toBe(".claude/agents/my-agent.md");
  });

  it("falls back to the identity key when the path equals the name", () => {
    expect(
      detailHeaderSubtitle({
        name: "Add comment to issue",
        path: "Add comment to issue",
        slug: "tool::_add_comment_to_issue",
      })
    ).toBe("_add_comment_to_issue");
  });

  it("falls back to the identity key when the path is empty", () => {
    expect(
      detailHeaderSubtitle({
        name: "readme",
        path: "",
        slug: "tool::my-tool",
      })
    ).toBe("my-tool");
  });

  it("omits the subtitle when path and key would only restate the name", () => {
    expect(
      detailHeaderSubtitle({
        name: "my-tool",
        path: "my-tool",
        slug: "tool::my-tool",
      })
    ).toBeNull();
  });

  it("omits the subtitle when the key restates the name only in a different case", () => {
    expect(
      detailHeaderSubtitle({
        name: "Explore",
        path: "explore",
        slug: "subagent::explore",
      })
    ).toBeNull();
  });

  it("treats a whitespace-padded duplicate as identical to the name", () => {
    expect(
      detailHeaderSubtitle({
        name: "my-tool",
        path: "  my-tool  ",
        slug: "tool::my-tool",
      })
    ).toBeNull();
  });
});

describe("detailHeaderSubtitle path disclosure (ISS-4805)", () => {
  const LEAKED_PATH =
    "/Users/marisol.ashgrove/Code/hermes-agent/optional-skills/security/1password/SKILL.md";

  it("never renders the absolute home path observed in production", () => {
    const subtitle =
      detailHeaderSubtitle({
        name: "1password",
        path: LEAKED_PATH,
        slug: "skill::1password",
      }) ?? "";

    expect(subtitle).not.toBe(LEAKED_PATH);
    expect(subtitle).not.toContain("marisol.ashgrove");
    expect(subtitle).not.toContain("/Users/");
  });

  it("falls back to the portable identity key instead", () => {
    expect(
      detailHeaderSubtitle({
        name: "1password",
        path: LEAKED_PATH,
        slug: "skill::1password-security",
      })
    ).toBe("1password-security");
  });

  it("drops the subtitle entirely when the key would only restate the name", () => {
    expect(
      detailHeaderSubtitle({
        name: "1password",
        path: LEAKED_PATH,
        slug: "skill::1password",
      })
    ).toBeNull();
  });

  it.each([
    ["/home/dev/agents/a.md"],
    ["~/agents/a.md"],
    ["C:\\Users\\dev\\agents\\a.md"],
    ["\\\\share\\agents\\a.md"],
  ])("rejects the machine-absolute path %j", (path) => {
    expect(
      detailHeaderSubtitle({ name: "a", path, slug: "subagent::a-key" })
    ).toBe("a-key");
  });

  it.each([
    [".claude/agents/a.md"],
    ["agents/a.md"],
    ["packages/app/agents/a.md"],
  ])("still renders the workspace-relative path %j", (path) => {
    expect(
      detailHeaderSubtitle({ name: "a", path, slug: "subagent::a-key" })
    ).toBe(path);
  });
});

describe("detailHeaderSubtitle content-hash identity (ISS-5518)", () => {
  const HASH_SLUG = `skill::${"c".repeat(64)}`;

  it("never publishes the 64-hex digest under the title", () => {
    const subtitle = detailHeaderSubtitle({
      name: "My Skill",
      path: "",
      slug: HASH_SLUG,
    });

    expect(subtitle).toBeNull();
  });

  it("still prefers a real definition path over dropping the subtitle", () => {
    expect(
      detailHeaderSubtitle({
        name: "My Skill",
        path: ".claude/skills/my-skill/SKILL.md",
        slug: HASH_SLUG,
      })
    ).toBe(".claude/skills/my-skill/SKILL.md");
  });

  it("leaves a legacy name-level slug's key fallback alone", () => {
    expect(
      detailHeaderSubtitle({
        name: "Read",
        path: "",
        slug: "tool::_read_file",
      })
    ).toBe("_read_file");
  });
});

describe("normalizeAgentSlug (ISS-4776)", () => {
  it("decodes a double-encoded slug back to its literal `kind::key` identity", () => {
    expect(normalizeAgentSlug("command%3A%3A%2F%2Fcl-ci-babysit")).toBe(
      "command:://cl-ci-babysit"
    );
  });

  it("leaves an already-decoded slug (literal `::`) untouched", () => {
    expect(normalizeAgentSlug("tool::_add_comment_to_issue")).toBe(
      "tool::_add_comment_to_issue"
    );
  });

  it("leaves a key with a legitimate literal `%` untouched (it already has `::`)", () => {
    expect(normalizeAgentSlug("tool::load%20test")).toBe("tool::load%20test");
  });

  it("leaves a `%`-bearing slug that does not decode to a `::` untouched", () => {
    expect(normalizeAgentSlug("just%20a%20name")).toBe("just%20a%20name");
  });

  it("returns the raw slug when a malformed percent sequence cannot decode", () => {
    expect(normalizeAgentSlug("plain%name")).toBe("plain%name");
  });
});
