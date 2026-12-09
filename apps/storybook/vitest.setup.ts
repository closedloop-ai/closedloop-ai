import "@testing-library/jest-dom/vitest";
import "../../packages/typescript-config/vitest-localstorage-setup";
import "../../packages/typescript-config/vitest-jsdom-setup";
import "../../packages/typescript-config/vitest-teardown-drain";
import { setProjectAnnotations } from "@storybook/react";
import { render } from "@testing-library/react";
import { beforeAll } from "vitest";
import preview from "./.storybook/preview";

const annotations = setProjectAnnotations([
  preview,
  { testingLibraryRender: render },
]);

beforeAll(annotations.beforeAll);
