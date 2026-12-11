import { composeStories, composeStory } from "@storybook/react";
import { configure, getConfig } from "storybook/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { stubContainerWidthPx } from "../../../packages/typescript-config/vitest-container-width-stub";
import storybookPackage from "../package.json";
import {
  resolveStorySweepTimeoutMs,
  STORY_SWEEP_COVERAGE_ENV,
  STORY_SWEEP_COVERAGE_FACTOR,
  STORY_SWEEP_MAX_TIMEOUT_MS,
  type StorySweepParameters,
  storySweepCoverageFactor,
  VITEST_DEFAULT_TEST_TIMEOUT_MS,
} from "./helpers/story-sweep-budget";

type StoryModule = Parameters<typeof composeStories>[0];
type ComposedStory = {
  globals?: { viewport?: { value?: string } };
  parameters?: { storySweep?: StorySweepParameters };
  run: () => Promise<void>;
};

const STORY_INSTALLED_GLOBALS = ["desktopApi"];
const STORY_VIEWPORT_DIMENSIONS = /^(\d+)-\d+$/;
const FLUSH_STORY_CLEANUPS = composeStory(
  { render: () => null },
  { title: "Story sweep/Flush cleanups" }
);

const storyModules = import.meta.glob<StoryModule>([
  "../stories/**/*.stories.js",
  "../stories/**/*.stories.jsx",
  "../stories/**/*.stories.mjs",
  "../stories/**/*.stories.ts",
  "../stories/**/*.stories.tsx",
  "../../../packages/app/*/components/**/*.stories.js",
  "../../../packages/app/*/components/**/*.stories.jsx",
  "../../../packages/app/*/components/**/*.stories.mjs",
  "../../../packages/app/*/components/**/*.stories.ts",
  "../../../packages/app/*/components/**/*.stories.tsx",
  "../../../packages/app/*/*/components/**/*.stories.js",
  "../../../packages/app/*/*/components/**/*.stories.jsx",
  "../../../packages/app/*/*/components/**/*.stories.mjs",
  "../../../packages/app/*/*/components/**/*.stories.ts",
  "../../../packages/app/*/*/components/**/*.stories.tsx",
  "../../../apps/desktop/src/renderer/components/**/*.stories.js",
  "../../../apps/desktop/src/renderer/components/**/*.stories.jsx",
  "../../../apps/desktop/src/renderer/components/**/*.stories.mjs",
  "../../../apps/desktop/src/renderer/components/**/*.stories.ts",
  "../../../apps/desktop/src/renderer/components/**/*.stories.tsx",
]);

const loaded = await Promise.all(
  Object.entries(storyModules)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(async ([storyPath, load]) => {
      try {
        return { storyPath, module: await load(), importError: null };
      } catch (error) {
        return { storyPath, module: null, importError: error };
      }
    })
);

const storySweeps = new Map<string, StorySweepParameters | undefined>();

describe("every indexed story mounts and plays", () => {
  beforeAll(() => {
    configure({ asyncUtilTimeout: STORY_PLAY_ASYNC_WAIT_MS });
  });
  afterAll(() => {
    configure({ asyncUtilTimeout: STORY_PLAY_DEFAULT_ASYNC_WAIT_MS });
  });

  it("hands every play the sweep's query wait", () => {
    expect(getConfig().asyncUtilTimeout).toBe(STORY_PLAY_ASYNC_WAIT_MS);
  });

  it("caps a story's requested timeout at the sweep maximum", () => {
    expect(resolveStorySweepTimeoutMs({ timeoutMs: 60_000 }, 1)).toBe(
      STORY_SWEEP_MAX_TIMEOUT_MS
    );
    expect(
      resolveStorySweepTimeoutMs(
        { timeoutMs: 60_000 },
        STORY_SWEEP_COVERAGE_FACTOR
      )
    ).toBe(STORY_SWEEP_MAX_TIMEOUT_MS * STORY_SWEEP_COVERAGE_FACTOR);
    expect(
      resolveStorySweepTimeoutMs(
        { coverageMs: 60_000 },
        STORY_SWEEP_COVERAGE_FACTOR
      )
    ).toBe(STORY_SWEEP_MAX_TIMEOUT_MS * STORY_SWEEP_COVERAGE_FACTOR);
  });

  it("caps a coverage-sized budget at the non-coverage maximum outside coverage", () => {
    const coverageMs = STORY_SWEEP_MAX_TIMEOUT_MS + 1000;
    expect(resolveStorySweepTimeoutMs({ coverageMs }, 1)).toBe(
      STORY_SWEEP_MAX_TIMEOUT_MS
    );
    expect(
      resolveStorySweepTimeoutMs({ coverageMs }, STORY_SWEEP_COVERAGE_FACTOR)
    ).toBe(coverageMs);
  });

  it("scales the default and declared budgets only when the coverage flag is on", () => {
    const coverage = storySweepCoverageFactor({
      [STORY_SWEEP_COVERAGE_ENV]: "1",
    });
    expect(resolveStorySweepTimeoutMs(undefined, coverage)).toBe(
      VITEST_DEFAULT_TEST_TIMEOUT_MS * STORY_SWEEP_COVERAGE_FACTOR
    );
    expect(resolveStorySweepTimeoutMs({ timeoutMs: 6000 }, coverage)).toBe(
      6000 * STORY_SWEEP_COVERAGE_FACTOR
    );
  });

  it("keeps the non-coverage budgets unchanged", () => {
    const nonCoverage = storySweepCoverageFactor({});
    expect(resolveStorySweepTimeoutMs(undefined, nonCoverage)).toBe(
      VITEST_DEFAULT_TEST_TIMEOUT_MS
    );
    expect(resolveStorySweepTimeoutMs({ timeoutMs: 6000 }, nonCoverage)).toBe(
      6000
    );
  });

  it("is put in coverage mode by test:coverage itself", () => {
    expect(storybookPackage.scripts["test:coverage"].split(" ")[0]).toBe(
      `${STORY_SWEEP_COVERAGE_ENV}=1`
    );
  });

  it("indexes a story corpus at all", () => {
    if (loaded.length === 0) {
      throw new Error(
        "story sweep matched zero files — the import.meta.glob patterns are wrong"
      );
    }
  });

  for (const { storyPath, module, importError } of loaded) {
    describe(storyPath, () => {
      if (importError !== null) {
        it("imports", () => {
          throw importError;
        });
        return;
      }

      const composed = composeStories(module as StoryModule);
      const names = Object.keys(composed);

      if (names.length === 0) {
        it("exports at least one story", () => {
          throw new Error(`${storyPath} exports no stories`);
        });
        return;
      }

      for (const name of names) {
        const runStory = composed[name].tags.includes("test") ? it : it.skip;
        const sweep: StorySweepParameters | undefined =
          composed[name].parameters?.storySweep;
        storySweeps.set(`${storyPath} > ${name}`, sweep);
        runStory(
          name,
          async () => {
            await runIsolated(composed[name]);
          },
          resolveStorySweepTimeoutMs(sweep, ACTIVE_COVERAGE_FACTOR)
        );
      }
    });
  }

  it("does not scale the 29 budgets sized under coverage again", () => {
    const coverageSized = [...storySweeps].filter(
      ([, sweep]) => sweep?.coverageMs !== undefined
    );
    expect(coverageSized.length).toBeLessThanOrEqual(29);
    for (const [id, sweep] of coverageSized) {
      expect(
        resolveStorySweepTimeoutMs(sweep, STORY_SWEEP_COVERAGE_FACTOR),
        id
      ).toBe(sweep?.coverageMs);
    }
  });

  it("registers every story with the budget its parameters resolve to", ({
    task,
  }) => {
    const coverageFactor = storySweepCoverageFactor(process.env);
    let registered = 0;
    for (const file of task.suite?.tasks ?? []) {
      for (const story of file.type === "suite" ? file.tasks : []) {
        const id = `${file.name} > ${story.name}`;
        if (story.type === "test" && storySweeps.has(id)) {
          expect(story.timeout, id).toBe(
            resolveStorySweepTimeoutMs(storySweeps.get(id), coverageFactor)
          );
          registered += 1;
        }
      }
    }
    expect(registered).toBe(storySweeps.size);
  });

  it("leaves no story-installed global behind", () => {
    const leaked = STORY_INSTALLED_GLOBALS.filter((key) =>
      Object.hasOwn(globalThis.window, key)
    );
    expect(
      leaked,
      `${leaked.join(", ")} survived the sweep — a later story could read it instead of its own fixture`
    ).toEqual([]);
  });
});

async function runIsolated(story: ComposedStory): Promise<void> {
  const target = globalThis.window;
  const saved = STORY_INSTALLED_GLOBALS.map(
    (key) => [key, Object.getOwnPropertyDescriptor(target, key)] as const
  );
  const href = target.location.href;
  const innerWidthDescriptor = Object.getOwnPropertyDescriptor(
    target,
    "innerWidth"
  );
  const viewportDimensions = STORY_VIEWPORT_DIMENSIONS.exec(
    story.globals?.viewport?.value ?? ""
  );
  let restoreContainerWidth: (() => void) | undefined;

  forgetLastFocusVisible(target.document);
  try {
    if (viewportDimensions) {
      const viewportWidth = Number(viewportDimensions[1]);
      Object.defineProperty(target, "innerWidth", {
        configurable: true,
        value: viewportWidth,
      });
      restoreContainerWidth = stubContainerWidthPx(viewportWidth);
    }
    await story.run();
  } finally {
    if (viewportDimensions) {
      await FLUSH_STORY_CLEANUPS.run();
    }
    target.history.replaceState(null, "", href);
    restoreContainerWidth?.();
    if (innerWidthDescriptor) {
      Object.defineProperty(target, "innerWidth", innerWidthDescriptor);
    } else {
      Reflect.deleteProperty(target, "innerWidth");
    }
    for (const [key, descriptor] of saved) {
      if (descriptor) {
        Object.defineProperty(target, key, descriptor);
      } else {
        Reflect.deleteProperty(target, key);
      }
    }
  }
}

function forgetLastFocusVisible(document: Document): void {
  const view = document.defaultView;
  if (!view) {
    return;
  }
  const probe = document.createElement("button");
  document.body.append(probe);
  probe.focus();
  probe.dispatchEvent(
    new view.KeyboardEvent("keydown", { bubbles: true, key: "a" })
  );
  probe.matches(":focus-visible");
  probe.dispatchEvent(new view.MouseEvent("mousedown", { bubbles: true }));
  probe.matches(":focus-visible");
  probe.blur();
  probe.remove();
}

const ACTIVE_COVERAGE_FACTOR = storySweepCoverageFactor(process.env);

const STORY_PLAY_DEFAULT_ASYNC_WAIT_MS = getConfig().asyncUtilTimeout;

// ISS-15266: a play's `findBy*` and `waitFor` give up after this wait, not the
// story budget. ISS-13882 sized it at 2 s for coverage as ceil(observed / 0.6);
// on CI a host 1.57x slower than typical (sweep 706 s vs 434-492 s) ran
// DetailsManyDocuments' first `findByRole` past 1 s outside coverage
// (batch 6d9b58b84a), so the same ceil(1.0 / 0.6) = 2 s holds in every mode.
const STORY_PLAY_ASYNC_WAIT_MS = 2000;
