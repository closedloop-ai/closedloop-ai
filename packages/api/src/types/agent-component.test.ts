import { describe, expect, it } from "vitest";
import {
  DefinitionVersionEditorRole,
  normalizeSourceOccurrenceType,
  SourceOccurrenceType,
} from "./agent-component";
import { ComponentScope } from "./component-scope";

describe("SourceOccurrenceType", () => {
  it("carries the FEA-3290 trio plus the four FEA-3982 provenance kinds", () => {
    expect(SourceOccurrenceType).toMatchObject({
      Repository: "repository",
      Local: "local",
      Pack: "pack",
      StaticFile: "static_file",
      Distributed: "distributed",
      BuiltinClaude: "builtin_claude",
      BuiltinCodex: "builtin_codex",
    });
  });
});

describe("normalizeSourceOccurrenceType (skew-safe)", () => {
  it("passes through every known value unchanged", () => {
    for (const value of Object.values(SourceOccurrenceType)) {
      expect(normalizeSourceOccurrenceType(value)).toBe(value);
    }
  });

  it("degrades an unknown, empty, null, or undefined value to Local", () => {
    expect(normalizeSourceOccurrenceType("something_from_a_newer_peer")).toBe(
      SourceOccurrenceType.Local
    );
    expect(normalizeSourceOccurrenceType("")).toBe(SourceOccurrenceType.Local);
    expect(normalizeSourceOccurrenceType(null)).toBe(
      SourceOccurrenceType.Local
    );
    expect(normalizeSourceOccurrenceType(undefined)).toBe(
      SourceOccurrenceType.Local
    );
  });
});

describe("DefinitionVersionEditorRole", () => {
  it("mirrors the DB enum literals", () => {
    expect(DefinitionVersionEditorRole).toMatchObject({
      Discoverer: "discoverer",
      Editor: "editor",
    });
  });
});

describe("ComponentScope (ISS-5009)", () => {
  it("mirrors the scope tokens the desktop deriver writes to agent_components.scope", () => {
    expect(ComponentScope).toMatchObject({
      User: "user",
      Project: "project",
      Plugin: "plugin",
    });
  });
});
