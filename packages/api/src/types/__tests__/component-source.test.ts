import { describe, expect, it } from "vitest";
import { ComponentScope } from "../component-scope.js";
import {
  ComponentSourceKind,
  ComponentSourceToken,
  classifyComponentSource,
  deriveComponentSource,
  MAX_COMPONENT_SOURCE_LENGTH,
  resolveComponentSource,
  stripUrlUserinfo,
  unionComponentSourceProvenance,
} from "../component-source.js";

const OVER_CAP = "p".repeat(MAX_COMPONENT_SOURCE_LENGTH + 1);

describe("deriveComponentSource", () => {
  it("reports the pack name for a pack-sourced component", () => {
    expect(
      deriveComponentSource({
        packId: "superpowers",
        installPath: "/w/.claude/plugins/superpowers/skills/browser",
        scope: ComponentScope.User,
        identityKeys: ["browser"],
      })
    ).toBe("superpowers");
  });

  it("reports the repository for a repo-linked component with no pack", () => {
    expect(
      deriveComponentSource({
        sourceUrl: "https://github.com/closedloop-ai/closedloop-ai",
        scope: ComponentScope.Project,
        projectPath: "/w/closedloop-ai",
        identityKeys: ["review-soul"],
      })
    ).toBe("https://github.com/closedloop-ai/closedloop-ai");
  });

  it("strips embedded credentials out of the repository identity", () => {
    expect(
      deriveComponentSource({
        sourceUrl: "https://alice:hunter2@github.com/acme/skills",
        identityKeys: ["browser"],
      })
    ).toBe("https://github.com/acme/skills");
  });

  it("reports `unknown`, not `organic`, for a pack id that is only the identity echoed back", () => {
    expect(
      deriveComponentSource({
        packId: "ClosedLoop",
        installPath: "/w/.claude/plugins/closedloop",
        identityKeys: ["closedloop"],
      })
    ).toBe(ComponentSourceToken.Unknown);
  });

  it("rejects a pack id that echoes ANY identity alias, not just the first", () => {
    expect(
      deriveComponentSource({
        packId: "ext-browser",
        installPath: "/w/.claude/skills/browser.md",
        identityKeys: ["browser", "ext-browser"],
      })
    ).toBe(ComponentSourceToken.Unknown);
  });

  it("does not call an installed plugin locally authored (ISS-6232)", () => {
    const installedPlugin = deriveComponentSource({
      packId: "gstack",
      installPath: "/w/.claude/plugins/gstack",
      scope: ComponentScope.User,
      identityKeys: ["gstack"],
    });
    const handWritten = deriveComponentSource({
      installPath: "/w/.claude/skills/triage.md",
      scope: ComponentScope.User,
      identityKeys: ["triage"],
    });
    expect(installedPlugin).not.toBe(ComponentSourceToken.Organic);
    expect(handWritten).toBe(ComponentSourceToken.Organic);
  });

  it("reports `unknown` for a plugin-scoped definition whose pack link has not landed", () => {
    expect(
      deriveComponentSource({
        scope: ComponentScope.Plugin,
        installPath: "/w/.claude/plugins/gstack/skills/browser.md",
        identityKeys: ["browser"],
      })
    ).toBe(ComponentSourceToken.Unknown);
  });

  it("still reports the pack for a plugin-scoped definition that HAS one", () => {
    expect(
      deriveComponentSource({
        packId: "gstack",
        scope: ComponentScope.Plugin,
        installPath: "/w/.claude/plugins/gstack/skills/browser.md",
        identityKeys: ["browser"],
      })
    ).toBe("gstack");
  });

  it.each([
    ["an install path", { installPath: "/w/.claude/skills/triage.md" }],
    ["a settings scope", { scope: ComponentScope.User }],
    ["a project root", { projectPath: "/w/closedloop-ai" }],
  ])(
    "reports `organic` for a locally-authored component known only by %s",
    (_label, provenance) => {
      expect(
        deriveComponentSource({ ...provenance, identityKeys: ["triage"] })
      ).toBe(ComponentSourceToken.Organic);
    }
  );

  it("reports `unknown` only when no provenance was captured at all", () => {
    expect(deriveComponentSource({ identityKeys: ["Explore"] })).toBe(
      ComponentSourceToken.Unknown
    );
  });

  it("keeps `organic` and `unknown` distinct — they are different facts", () => {
    const authoredHere = deriveComponentSource({
      installPath: "/w/.claude/skills/triage.md",
      identityKeys: ["triage"],
    });
    const undetermined = deriveComponentSource({ identityKeys: ["triage"] });
    expect(authoredHere).toBe(ComponentSourceToken.Organic);
    expect(undetermined).toBe(ComponentSourceToken.Unknown);
    expect(authoredHere).not.toBe(undetermined);
  });

  it.each([
    ["everything absent", {}],
    ["everything null", { packId: null, sourceUrl: null, scope: null }],
    [
      "everything whitespace",
      { packId: "  ", sourceUrl: " ", scope: "", installPath: "   " },
    ],
    ["a pack that is the identity", { packId: "x", identityKeys: ["x"] }],
  ])("never returns an empty string for %s", (_label, provenance) => {
    const derived = deriveComponentSource(provenance);
    expect(derived).not.toBe("");
    expect(derived.trim()).toBe(derived);
    expect(derived.length).toBeGreaterThan(0);
  });

  it.each([
    ["pack id", { packId: OVER_CAP }],
    ["repository", { sourceUrl: `https://example.com/${OVER_CAP}` }],
  ])(
    "never emits an over-cap %s — a caller cannot amplify one field into megabytes of response",
    (_label, provenance) => {
      const derived = deriveComponentSource(provenance);
      expect(derived).toBe(ComponentSourceToken.Unknown);
      expect(derived.length).toBeLessThanOrEqual(MAX_COMPONENT_SOURCE_LENGTH);
    }
  );
});

describe("classifyComponentSource", () => {
  it.each([
    [
      "a pack",
      { packId: "gstack", identityKeys: ["browser"] },
      "gstack",
      ComponentSourceKind.Pack,
    ],
    [
      "a repository",
      { sourceUrl: "https://github.com/acme/skills" },
      "https://github.com/acme/skills",
      ComponentSourceKind.Repository,
    ],
    [
      "local authorship",
      { installPath: "/w/.claude/skills/triage.md" },
      ComponentSourceToken.Organic,
      ComponentSourceKind.Organic,
    ],
    ["nothing", {}, ComponentSourceToken.Unknown, ComponentSourceKind.Unknown],
  ])("discriminates %s", (_label, provenance, value, kind) => {
    expect(classifyComponentSource(provenance)).toEqual({ value, kind });
  });

  it("distinguishes a pack literally named `organic` from the organic terminal", () => {
    const pack = classifyComponentSource({
      packId: ComponentSourceToken.Organic,
      identityKeys: ["browser"],
    });
    const terminal = classifyComponentSource({
      installPath: "/w/.claude/skills/browser.md",
      identityKeys: ["browser"],
    });
    expect(pack.value).toBe(terminal.value);
    expect(pack.kind).toBe(ComponentSourceKind.Pack);
    expect(terminal.kind).toBe(ComponentSourceKind.Organic);
  });
});

describe("resolveComponentSource", () => {
  it.each([[""], ["   "], [null], [undefined]])(
    "derives when the persisted value is the %p sentinel",
    (stored) => {
      expect(
        resolveComponentSource(stored, {
          packId: "gstack",
          identityKeys: ["browser"],
        })
      ).toEqual({ value: "gstack", kind: ComponentSourceKind.Pack });
    }
  );

  it("keeps a persisted value once one has been written, and states no kind for it", () => {
    expect(
      resolveComponentSource("code-review", { identityKeys: ["critic"] })
    ).toEqual({ value: "code-review" });
  });
});

describe("unionComponentSourceProvenance", () => {
  it("resolves a component observed from more than one source to the pack", () => {
    const folded = unionComponentSourceProvenance(
      [
        {
          installPath: "/w/.claude/skills/browser.md",
          scope: ComponentScope.User,
        },
        { packId: "gstack", installPath: "/w/.claude/plugins/gstack/browser" },
      ],
      ["browser"]
    );
    expect(deriveComponentSource(folded)).toBe("gstack");
  });

  it("prefers a real pack on a later row over the canonical row's identity echo", () => {
    const folded = unionComponentSourceProvenance(
      [
        { packId: "browser", installPath: "/w/.claude/plugins/browser" },
        { packId: "gstack", installPath: "/w/.claude/plugins/gstack/browser" },
      ],
      ["browser"]
    );
    expect(folded.packId).toBe("gstack");
    expect(deriveComponentSource(folded)).toBe("gstack");
  });

  it("rejects an echo of a per-row identity alias the fold does not carry", () => {
    const folded = unionComponentSourceProvenance(
      [
        {
          packId: "ext-browser",
          installPath: "/w/.claude/skills/browser.md",
          identityKeys: ["browser", "ext-browser"],
        },
      ],
      ["browser"]
    );
    expect(deriveComponentSource(folded)).toBe(ComponentSourceToken.Unknown);
  });

  it("does not let an over-cap pack id mask a valid one on another row", () => {
    const folded = unionComponentSourceProvenance(
      [{ packId: OVER_CAP }, { packId: "gstack" }],
      ["browser"]
    );
    expect(folded.packId).toBe("gstack");
  });

  it("falls through to the repository when no observer saw a pack", () => {
    const folded = unionComponentSourceProvenance(
      [
        { scope: ComponentScope.Project, projectPath: "/w/closedloop-ai" },
        { sourceUrl: "https://github.com/acme/skills" },
      ],
      ["browser"]
    );
    expect(deriveComponentSource(folded)).toBe(
      "https://github.com/acme/skills"
    );
  });

  it("carries the identity keys through so a pack echo is still rejected", () => {
    const folded = unionComponentSourceProvenance(
      [{ packId: "gstack", installPath: "/w/plugins/gstack" }],
      ["GStack"]
    );
    expect(folded.identityKeys).toEqual(["gstack"]);
    expect(deriveComponentSource(folded)).toBe(ComponentSourceToken.Unknown);
  });

  it("reports `unknown` when no observer captured anything", () => {
    expect(
      deriveComponentSource(
        unionComponentSourceProvenance([{}, {}], ["explore"])
      )
    ).toBe(ComponentSourceToken.Unknown);
  });
});

describe("stripUrlUserinfo", () => {
  it("leaves a credential-free URL untouched", () => {
    expect(stripUrlUserinfo("https://github.com/acme/skills")).toBe(
      "https://github.com/acme/skills"
    );
  });

  it.each([
    [
      "git+https://alice:ghp_secret@github.com/acme/skills",
      "git+https://github.com/acme/skills",
    ],
    [
      "ssh://git:secret@github.com/acme/skills.git",
      "ssh://github.com/acme/skills.git",
    ],
    [
      "git+ssh://git@github.com/acme/skills.git",
      "git+ssh://github.com/acme/skills.git",
    ],
    [
      "HTTPS://alice:secret@github.com/acme/skills",
      "HTTPS://github.com/acme/skills",
    ],
    [" https://alice:ghp_tok@github.com/acme", " https://github.com/acme"],
    ["\nhttps://alice:ghp_tok@github.com/acme", "\nhttps://github.com/acme"],
  ])(
    "removes the userinfo from the scheme remote %s (ISS-14317)",
    (url, expected) => {
      expect(stripUrlUserinfo(url)).toBe(expected);
    }
  );

  it("leaves the scp-style remote git@github.com:acme/skills.git unchanged", () => {
    expect(stripUrlUserinfo("git@github.com:acme/skills.git")).toBe(
      "git@github.com:acme/skills.git"
    );
  });

  it.each([
    ["user:secret@host:path", "host:path"],
    ["deploy:ghp_tok@github.com:acme/skills.git", "github.com:acme/skills.git"],
    ["a:b@c@github.com:acme/skills.git", "github.com:acme/skills.git"],
    ["  alice:tok@github.com:acme/skills.git", "  github.com:acme/skills.git"],
    [
      "user:pw@example.com:repo@backup:archive.git",
      "example.com:repo@backup:archive.git",
    ],
  ])(
    "removes the user:password from the scp-style remote %s (ISS-14317)",
    (url, expected) => {
      expect(stripUrlUserinfo(url)).toBe(expected);
    }
  );

  it.each([
    "github.com:acme/skills.git",
    "github.com:acme/sk@lls.git",
    "./local/a@b:c",
    "/srv/repos/a@b:c",
    "alice@example.com",
    "deploy@git.example.com:/srv/skills.git",
    "  git@github.com:acme/skills.git",
    "git@example.com:repo@backup:archive.git",
  ])("leaves %s untouched: it carries no credential", (url) => {
    expect(stripUrlUserinfo(url)).toBe(url);
  });

  it.each([
    ["https://alice:secret@github.com?ref=main", "https://github.com?ref=main"],
    ["https://alice:secret@github.com#readme", "https://github.com#readme"],
    [
      "https://alice:secret@github.com/acme/skills?u=a@b",
      "https://github.com/acme/skills?u=a@b",
    ],
    ["https://alice:secret@github.com?u=a@b", "https://github.com?u=a@b"],
    [
      "https://alice:p%2F%3F%23%40ss@github.com/acme",
      "https://github.com/acme",
    ],
  ])(
    "ends the authority at the first `/`, `?` or `#` in %s (ISS-14317)",
    (url, expected) => {
      expect(stripUrlUserinfo(url)).toBe(expected);
    }
  );

  it.each([
    "https://github.com?ref=a@b",
    "https://github.com#a@b",
    "https://github.com/acme/skills?ref=a@b#c@d",
  ])(
    "does not treat an `@` in the query or fragment of %s as a delimiter",
    (url) => {
      expect(stripUrlUserinfo(url)).toBe(url);
    }
  );

  it("removes the WHOLE userinfo when the password contains a raw `@`", () => {
    const stripped = stripUrlUserinfo("https://alice:pa@ss@example.com/repo");
    expect(stripped).toBe("https://example.com/repo");
    expect(stripped).not.toContain("ss@");
    expect(stripped).not.toContain("pa");
  });

  it("does not treat an `@` in the PATH as a userinfo delimiter", () => {
    expect(stripUrlUserinfo("https://example.com/@acme/skills")).toBe(
      "https://example.com/@acme/skills"
    );
  });
});
