import assert from "node:assert/strict";
import { test } from "vitest";
import {
  CONTENT_SCROLLBAR_WIDTH,
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  MIN_WINDOW_WIDTH,
  SESSIONS_CONTENT_WIDTH,
  SESSIONS_STRIP_COMPUTED_TRACK_WIDTH,
  SESSIONS_STRIP_TRACK_WIDTH,
} from "../src/shared/window-defaults.js";
import {
  findBrowserWindowOptions,
  parseWindowSource,
  topLevelPropertyValueText,
} from "./helpers/window-source-ast.js";

const PROVEN_DEFAULT_WIDTH = 1400;
const LAPTOP_MAX_WIDTH = 1440;

const WORK_AREA_SAFE_HEIGHT = 800;

test("FEA-4001: default fresh-window size is the proven 1400 x 800, laptop-safe", () => {
  assert.equal(
    DEFAULT_WINDOW_WIDTH,
    PROVEN_DEFAULT_WIDTH,
    `default width must be the proven ${PROVEN_DEFAULT_WIDTH}px so the dashboard summary-card titles stay single-line (got ${DEFAULT_WINDOW_WIDTH}px)`
  );
  assert.ok(
    DEFAULT_WINDOW_WIDTH < LAPTOP_MAX_WIDTH,
    `default width must stay STRICTLY under ${LAPTOP_MAX_WIDTH}px so a fresh window opens inset on the smallest supported display rather than flush to both edges (got ${DEFAULT_WINDOW_WIDTH}px)`
  );
  assert.equal(
    DEFAULT_WINDOW_HEIGHT,
    WORK_AREA_SAFE_HEIGHT,
    `default height must be ${WORK_AREA_SAFE_HEIGHT}px — the 1440 x 900 work area left after the menu bar AND the default bottom Dock — so the window's bottom edge is not opened behind the Dock (got ${DEFAULT_WINDOW_HEIGHT}px)`
  );
});

test("FEA-4001: BrowserWindow uses the default-size constants, not literals", () => {
  const source = parseWindowSource();
  const [options] = findBrowserWindowOptions(source);
  assert.ok(options, "expected a new BrowserWindow({ ... }) call");

  assert.equal(
    topLevelPropertyValueText(options, "width", source),
    "DEFAULT_WINDOW_WIDTH"
  );
  assert.equal(
    topLevelPropertyValueText(options, "height", source),
    "DEFAULT_WINDOW_HEIGHT"
  );
});

test("the Desktop window enforces the 640px minimum supported width", () => {
  assert.equal(MIN_WINDOW_WIDTH, 640);
  const source = parseWindowSource();
  const [options] = findBrowserWindowOptions(source);
  assert.ok(options, "expected a new BrowserWindow({ ... }) call");
  assert.equal(
    topLevelPropertyValueText(options, "minWidth", source),
    "MIN_WINDOW_WIDTH"
  );
});

test("#4445: the derived Sessions widths reconcile as one chain off the default", () => {
  assert.equal(
    SESSIONS_STRIP_TRACK_WIDTH,
    SESSIONS_STRIP_COMPUTED_TRACK_WIDTH - CONTENT_SCROLLBAR_WIDTH,
    "the measured strip track must be the computed one less the scrollbar — if these drift apart the 13px gap is unattributable again"
  );

  assert.deepEqual(
    {
      content: SESSIONS_CONTENT_WIDTH,
      computedTrack: SESSIONS_STRIP_COMPUTED_TRACK_WIDTH,
      measuredTrack: SESSIONS_STRIP_TRACK_WIDTH,
    },
    { content: 1128, computedTrack: 1112, measuredTrack: 1099 },
    "re-derive the desktop widths pinned in packages/app/shared/components/__tests__/summary-card-row-column-cardinality.test.tsx, packages/app/shared/hooks/__tests__/use-summary-card-columns.test.ts, packages/app/shared/components/__tests__/summary-card-row-density-tier.test.tsx and apps/desktop/src/renderer/components/sessions/__tests__/sessions-table-column-fold.test.tsx"
  );
});
