import { deterministicUuid } from "./helpers";

export function seedStorybookStoryArtifactId(organizationId: string): string {
  return deterministicUuid(
    `artifact:storybook-story:${organizationId}:seed-story`
  );
}
