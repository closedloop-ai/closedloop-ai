import process from "node:process";
import { checkStateOrder } from "./story-state-order.mjs";
import {
  collectAppCoreStoryFiles,
  collectDesktopStoryFiles,
  collectRootStoryFiles,
} from "./sync-component-catalog.mjs";

const { checked, errors } = checkStateOrder([
  ...collectRootStoryFiles(),
  ...collectAppCoreStoryFiles(),
  ...collectDesktopStoryFiles(),
]);
for (const message of errors) {
  console.error(message);
}
if (errors.length > 0) {
  process.exitCode = 1;
} else {
  console.log(`Storybook state order: ${checked} page-tree entries in order.`);
}
