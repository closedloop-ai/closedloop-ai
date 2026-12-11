export const ReadInitiator = {
  User: "user",
  Background: "background",
} as const;
export type ReadInitiator = (typeof ReadInitiator)[keyof typeof ReadInitiator];
