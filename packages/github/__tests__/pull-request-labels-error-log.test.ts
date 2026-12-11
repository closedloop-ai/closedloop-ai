import { mapTagsToPullRequestLabels } from "@repo/api/src/types/pull-request-label";
import { TagColor } from "@repo/api/src/types/tag";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const mocks = vi.hoisted(() => {
  // The real `log` reads DD_LOGS_JSON and binds `console.warn` once, when it
  // loads, so both are in place before the imports below. Each test reads the
  // JSON line a deployed runtime writes, serialized through `jsonReplacer`.
  vi.stubEnv("DD_LOGS_JSON", "1");
  return { consoleWarn: vi.spyOn(console, "warn") };
});

import type { Octokit } from "@octokit/rest";
import { reconcilePullRequestLabels } from "../pull-request-labels";

const TARGET = { owner: "acme", repo: "widgets", pullNumber: 42 };
const LABEL_NOT_FOUND_STATUS = 404;

const listLabelsOnIssue = vi.fn();
const listLabelsForRepo = vi.fn();
const getLabel = vi.fn();
const createLabel = vi.fn();
const addLabels = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  mocks.consoleWarn.mockImplementation(() => undefined);
  listLabelsOnIssue.mockResolvedValue({ data: [] });
  listLabelsForRepo.mockResolvedValue({ data: [] });
  getLabel.mockResolvedValue({ data: {} });
  createLabel.mockResolvedValue({ data: {} });
  addLabels.mockResolvedValue({ data: [] });
});

afterAll(() => {
  vi.unstubAllEnvs();
});

// ISS-12824: these lines logged `error.message`, so the RequestError the
// ticket quotes logged `error: ""` with no name or stack to say why.
describe("pull request label failure logs", () => {
  it.each([
    {
      arm: "a failed add",
      message: "[pull-request-labels] Failed to add labels to pull request",
      labelCount: 1,
      fail: (error: Error) => {
        addLabels.mockRejectedValue(error);
      },
    },
    {
      arm: "a failed lookup",
      message: "[pull-request-labels] Failed to read repository labels",
      labelCount: 1,
      fail: (error: Error) => {
        getLabel.mockRejectedValue(error);
      },
    },
    {
      arm: "a failed list",
      message: "[pull-request-labels] Failed to read repository labels",
      labelCount: 10,
      fail: (error: Error) => {
        listLabelsForRepo.mockRejectedValue(error);
      },
    },
    {
      arm: "a failed create",
      message: "[pull-request-labels] Failed to create repository label",
      labelCount: 1,
      fail: (error: Error) => {
        getLabel.mockRejectedValue(
          Object.assign(new Error("Not Found"), {
            status: LABEL_NOT_FOUND_STATUS,
          })
        );
        createLabel.mockRejectedValue(error);
      },
    },
  ])(
    "logs $arm with the error's name, message and stack, redacted",
    async ({ message, labelCount, fail }) => {
      const error = new TypeError(`${ERROR_TEXT} ${INSTALLATION_TOKEN}`);
      fail(error);

      await reconcilePullRequestLabels(
        makeOctokit(),
        TARGET,
        labelsFor(labelCount)
      );

      const lines = warnLinesWithMessage(message);
      expect(lines).toHaveLength(1);
      // The stack's first line repeats the message, so the token sits in both
      // fields and a line carrying neither proves both were redacted.
      const stack = error.stack ?? "";
      expect(stack).toContain(INSTALLATION_TOKEN);
      expect(lines[0]).not.toContain(INSTALLATION_TOKEN);
      const frames = stack.slice(stack.indexOf("\n"));
      expect(frames.length).toBeGreaterThan(1);
      expect(WarnLine.parse(JSON.parse(lines[0])).error).toEqual({
        name: error.name,
        message: expect.stringContaining(ERROR_TEXT),
        stack: expect.stringContaining(frames),
      });
    }
  );
});

/** Secret-shaped, so only the value-based redaction rule can catch it. */
const INSTALLATION_TOKEN = `ghs_${"A".repeat(36)}`;
const ERROR_TEXT = "GitHub rejected installation token";

const WarnLine = z.object({ message: z.string(), error: z.unknown() });

/**
 * Minimal Octokit stand-in: the module only reaches into `rest.issues`, so a
 * structural stub keeps the test at the boundary the production code uses.
 */
function makeOctokit(): Octokit {
  return {
    rest: {
      issues: {
        listLabelsOnIssue,
        listLabelsForRepo,
        getLabel,
        createLabel,
        addLabels,
      },
    },
  } as unknown as Octokit;
}

function labelsFor(count: number) {
  return mapTagsToPullRequestLabels(
    Array.from({ length: count }, (_unused, index) => ({
      name: `tag-${index}`,
      color: TagColor.Teal,
    }))
  ).labels;
}

function warnLinesWithMessage(message: string): string[] {
  return mocks.consoleWarn.mock.calls
    .map(([line]) => String(line))
    .filter((line) => WarnLine.parse(JSON.parse(line)).message === message);
}
