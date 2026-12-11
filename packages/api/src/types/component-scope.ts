export const ComponentScope = {
  User: "user",
  Project: "project",
  Plugin: "plugin",
} as const;
export type ComponentScope =
  (typeof ComponentScope)[keyof typeof ComponentScope];
