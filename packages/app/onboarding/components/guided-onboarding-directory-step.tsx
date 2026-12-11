"use client";

import { Button } from "@repo/design-system/components/ui/button";
import type { ReactNode } from "react";
import type {
  AutoExcludedDirectory,
  DirectoryScopeEntry,
  DirectoryScopeListCopy,
} from "../../shared/components/directory-scope-list";
import {
  type AddDirectoryAdapter,
  DirectoryScopeListWithAdd,
} from "../../shared/components/directory-scope-list-with-add";
import {
  GuidedOnboardingBackButton,
  GuidedOnboardingStepLayout,
} from "./guided-onboarding-step-layout";

export type GuidedOnboardingDirectoryStepCopy = {
  eyebrow: string;
  title: string;
  description: string;
  continueLabel: string;
};

export const DirectoryStepSelection = {
  None: "none",
  Some: "some",
} as const;
export type DirectoryStepSelection =
  (typeof DirectoryStepSelection)[keyof typeof DirectoryStepSelection];

export type GuidedOnboardingDirectoryStepProps = {
  annotation?: ReactNode;
  brand: ReactNode;
  copy: GuidedOnboardingDirectoryStepCopy;
  listCopy: DirectoryScopeListCopy;
  entries: readonly DirectoryScopeEntry[];
  includedIds: readonly string[];
  onIncludedIdsChange: (includedIds: string[]) => void;
  autoExcluded?: readonly AutoExcludedDirectory[];
  defaultExpandedIds?: readonly string[];
  add?: AddDirectoryAdapter;
  onBack?: () => void;
  onContinue: (includedIds: string[]) => void;
};

export function GuidedOnboardingDirectoryStep({
  add,
  annotation,
  autoExcluded,
  brand,
  copy,
  defaultExpandedIds,
  entries,
  includedIds,
  listCopy,
  onBack,
  onContinue,
  onIncludedIdsChange,
}: GuidedOnboardingDirectoryStepProps) {
  const selection =
    includedIds.length === 0
      ? DirectoryStepSelection.None
      : DirectoryStepSelection.Some;

  return (
    <GuidedOnboardingStepLayout
      annotation={annotation}
      body={
        <DirectoryScopeListWithAdd
          add={add}
          autoExcluded={autoExcluded}
          className="mt-7"
          copy={listCopy}
          defaultExpandedIds={defaultExpandedIds}
          entries={entries}
          includedIds={includedIds}
          onIncludedIdsChange={onIncludedIdsChange}
        />
      }
      brand={brand}
      description={copy.description}
      eyebrow={copy.eyebrow}
      footer={
        <>
          <GuidedOnboardingBackButton onBack={onBack} />
          <Button
            className="w-full sm:w-56"
            data-selection={selection}
            onClick={() => onContinue([...includedIds])}
            size="lg"
            type="button"
          >
            {copy.continueLabel}
          </Button>
        </>
      }
      title={copy.title}
    />
  );
}
