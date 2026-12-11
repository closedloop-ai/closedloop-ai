export type GeneratedPrerequisite = {
  file: string;
  producedBy: string;
};

export declare const GENERATED_PREREQUISITES: readonly GeneratedPrerequisite[];

export declare function dependencyBuildPrerequisites(
  repoRoot: string
): readonly GeneratedPrerequisite[];

export declare function allPrerequisites(
  repoRoot: string
): readonly GeneratedPrerequisite[];

export declare function missingPrerequisites(
  desktopDir: string
): readonly GeneratedPrerequisite[];

export declare function prerequisiteProblem(
  desktopDir: string
): string | undefined;
