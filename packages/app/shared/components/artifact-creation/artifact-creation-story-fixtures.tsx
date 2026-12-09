// gardener-support: test and story data, not shipped
"use client";

import { Button } from "@repo/design-system/components/ui/button";
import {
  BotIcon,
  FileIcon,
  GitBranchIcon,
  PanelsTopLeftIcon,
  SquareCheckIcon,
  TagIcon,
  UserRoundIcon,
} from "lucide-react";
import { useState } from "react";
import { ArtifactCreationDialog } from "./artifact-creation-dialog";
import {
  type ArtifactCreationField,
  type ArtifactCreationFieldValues,
  CreationFieldPlacement,
  type CreationFieldValue,
  creationOptionsFromLabels,
} from "./artifact-creation-schema";
import { artifactTypeCreationField } from "./artifact-type-picker";

export const CreationOutcome = {
  Succeed: "succeed",
  Fail: "fail",
  Pending: "pending",
} as const;
export type CreationOutcome =
  (typeof CreationOutcome)[keyof typeof CreationOutcome];

export const FIXTURE_CREATE_FAILURE = "Fixture request failed";
export const FIXTURE_PERMISSION_FAILURE =
  "Only admins can create documents here";

const CREATION_FIXTURE_OWNERS = [
  "Ottilie Eastwick",
  "Pascoe Birchall",
  "Sam Chen",
  "Jordan Lee",
];

export const ARTIFACT_TYPE_OPTIONS = [
  {
    icon: <FileIcon />,
    label: "Document",
    value: "Document",
  },
  { icon: <SquareCheckIcon />, label: "Issue", value: "Issue" },
  {
    icon: <BotIcon />,
    label: "Agentic Component",
    value: "Agentic Component",
  },
  {
    icon: <PanelsTopLeftIcon />,
    label: "Prototype",
    value: "Prototype",
  },
];

export function genericCreationFields({
  readOnly = false,
}: Readonly<{ readOnly?: boolean }> = {}): ArtifactCreationField[] {
  return [
    artifactTypeCreationField({ options: ARTIFACT_TYPE_OPTIONS }),
    {
      icon: <UserRoundIcon />,
      id: "owner",
      kind: "choice",
      label: "Owner",
      options: creationOptionsFromLabels(CREATION_FIXTURE_OWNERS),
      placement: CreationFieldPlacement.Property,
      readOnly,
      searchLabel: "Assign owner…",
    },
    {
      formatSelection: (selected) =>
        selected.map((option) => option.label).join(", "),
      icon: <TagIcon />,
      id: "tags",
      kind: "choice",
      label: "Tags",
      multiple: true,
      options: creationOptionsFromLabels([
        "Foundations",
        "Product",
        "Prototype",
        "Research",
        "UX",
      ]),
      placement: CreationFieldPlacement.Property,
      searchLabel: "Add tags…",
    },
    {
      icon: <GitBranchIcon className="size-4 text-muted-foreground" />,
      id: "repository",
      kind: "text",
      label: "Repository",
      placement: CreationFieldPlacement.Overflow,
      readOnly,
    },
  ];
}

export type ArtifactCreationStoryHostProps = {
  outcome: CreationOutcome;
  failureMessage: string;
  initialTitle: string;
  initialBody: string;
  initialValues: ArtifactCreationFieldValues;
  readOnly: boolean;
  defaultExpanded: boolean;
  createMore: boolean;
  startOpen: boolean;
  confirmDiscard?: boolean;
  onCreated: (title: string) => void;
};

export function ArtifactCreationStoryHost({
  createMore: createMoreDefault,
  defaultExpanded,
  confirmDiscard,
  failureMessage,
  initialBody,
  initialTitle,
  initialValues,
  onCreated,
  outcome,
  readOnly,
  startOpen,
}: Readonly<ArtifactCreationStoryHostProps>) {
  const [open, setOpen] = useState(startOpen);
  const [title, setTitle] = useState(initialTitle);
  const [body, setBody] = useState(initialBody);
  const [values, setValues] =
    useState<ArtifactCreationFieldValues>(initialValues);
  const [createMore, setCreateMore] = useState(createMoreDefault);
  const [dirtyResetVersion, setDirtyResetVersion] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);

  const reset = () => {
    setTitle("");
    setBody("");
    setValues(initialValues);
    setCreateMore(createMoreDefault);
    setFailed(false);
  };

  const submit = () => {
    if (outcome === CreationOutcome.Pending) {
      setSubmitting(true);
      return;
    }
    if (outcome === CreationOutcome.Fail) {
      setFailed(true);
      return;
    }
    onCreated(title.trim());
    if (createMore) {
      setTitle("");
      setBody("");
      setDirtyResetVersion((version) => version + 1);
      return;
    }
    reset();
    setOpen(false);
  };

  return (
    <>
      <Button onClick={() => setOpen(true)} type="button">
        Add artifact
      </Button>
      <ArtifactCreationDialog
        body={body}
        confirmDiscard={confirmDiscard}
        createMore={{ checked: createMore, onCheckedChange: setCreateMore }}
        defaultExpanded={defaultExpanded}
        failure={failed ? { description: failureMessage } : null}
        onBodyChange={setBody}
        onOpenChange={setOpen}
        onReset={reset}
        onSubmit={submit}
        onTitleChange={setTitle}
        onValueChange={(fieldId: string, next: CreationFieldValue) =>
          setValues((current) => ({ ...current, [fieldId]: next }))
        }
        open={open}
        resetDirtyBaselineVersion={dirtyResetVersion}
        schema={{
          description:
            "Create an artifact with the shared metadata available across artifact types.",
          fields: genericCreationFields({ readOnly }),
          noun: "artifact",
        }}
        submitting={submitting}
        title={title}
        values={values}
      />
    </>
  );
}
