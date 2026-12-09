import { BranchCommentsState } from "@repo/api/src/types/branch";
import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BranchProviderCommentsAvailability } from "../branch-comments-model";
import {
  renderWorkspace,
  stubMatchMedia,
} from "./branch-comments-workspace.test-fixtures";

const STALE = "GitHub comments may be stale.";
const MIXED = "GitHub comments combine evidence collected at different times.";
const PROVIDER_CAP = "GitHub capped the available provider result.";
const RESPONSE_CAP = "ClosedLoop capped the displayed provider response.";
const UNSPECIFIED_CAP = "Provider comment coverage is truncated.";
const BASE_AVAILABILITY: BranchProviderCommentsAvailability = {
  bodyTruncatedCount: 0,
  mixedProjection: false,
  omittedComments: 0,
  providerTruncated: false,
  responseTruncated: false,
  stale: false,
  state: BranchCommentsState.OverLimitTruncated,
};

beforeEach(() => {
  stubMatchMedia(() => false);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("branch provider availability", () => {
  const show = (providerAvailability: BranchProviderCommentsAvailability) =>
    renderWorkspace({ providerAvailability });
  it.each([
    {
      name: "all facts, with singular counts",
      facts: {
        bodyTruncatedCount: 1,
        mixedProjection: true,
        omittedComments: 1,
        providerTruncated: true,
        responseTruncated: true,
        state: BranchCommentsState.StaleMixed,
      },
      expected: [
        STALE,
        MIXED,
        PROVIDER_CAP,
        RESPONSE_CAP,
        "1 GitHub comment is omitted from this bounded result.",
        "1 GitHub comment body is shortened.",
      ],
    },
    {
      name: "stale flag, unspecified cap, and plural counts",
      facts: { bodyTruncatedCount: 2, omittedComments: 3, stale: true },
      expected: [
        STALE,
        UNSPECIFIED_CAP,
        "3 GitHub comments are omitted from this bounded result.",
        "2 GitHub comment bodies are shortened.",
      ],
    },
    {
      name: "stale state alone",
      facts: { state: BranchCommentsState.StaleMixed },
      expected: [STALE],
    },
    {
      name: "provider cap alone",
      facts: { providerTruncated: true },
      expected: [PROVIDER_CAP],
    },
    {
      name: "response cap alone",
      facts: { responseTruncated: true },
      expected: [RESPONSE_CAP],
    },
    {
      name: "unspecified cap alone",
      facts: {},
      expected: [UNSPECIFIED_CAP],
    },
  ])("discloses $name", ({ facts, expected }) => {
    show({ ...BASE_AVAILABILITY, ...facts });
    expect(
      within(screen.getByRole("status"))
        .getAllByRole("listitem")
        .map((item) => item.textContent)
    ).toEqual(expected);
  });
});

it("omits the disclosure when the live provider has no coverage limitations", () => {
  renderWorkspace({
    providerAvailability: {
      ...BASE_AVAILABILITY,
      state: BranchCommentsState.Populated,
    },
  });

  expect(screen.queryByRole("status")).not.toBeInTheDocument();
});

it("discloses counts from a populated provider without adding a stale or cap message", () => {
  renderWorkspace({
    providerAvailability: {
      ...BASE_AVAILABILITY,
      bodyTruncatedCount: 1,
      omittedComments: 1,
      state: BranchCommentsState.Populated,
    },
  });

  expect(
    within(screen.getByRole("status"))
      .getAllByRole("listitem")
      .map((item) => item.textContent)
  ).toEqual([
    "1 GitHub comment is omitted from this bounded result.",
    "1 GitHub comment body is shortened.",
  ]);
});
