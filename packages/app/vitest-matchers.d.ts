import "vitest";

// Storybook's @vitest/browser-playwright puts @vitest/browser's browser-mode
declare module "vitest" {
  // biome-ignore lint/style/useConsistentTypeDefinitions: Vitest module augmentation requires `interface` for declaration merging.
  interface Assertion<R extends void | Promise<void> = void, T = unknown> {
    toHaveTextContent(
      text: string | number | RegExp,
      options?: { normalizeWhitespace: boolean }
    ): R;
  }
}
