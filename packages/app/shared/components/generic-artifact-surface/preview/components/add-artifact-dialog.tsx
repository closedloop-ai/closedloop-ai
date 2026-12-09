"use client";

import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { ArtifactCreationDialog } from "@repo/app/shared/components/artifact-creation/artifact-creation-dialog";
import {
  CreationFieldPlacement,
  type CreationFieldValue,
  type ArtifactCreationField as CreationSchemaField,
  creationOptionsFromLabels,
} from "@repo/app/shared/components/artifact-creation/artifact-creation-schema";
import {
  ARTIFACT_TYPE_FIELD_ID,
  artifactTypeCreationField,
} from "@repo/app/shared/components/artifact-creation/artifact-type-picker";
import { capitalize } from "@repo/app/shared/lib/capitalize";
import { Button } from "@repo/design-system/components/ui/button";
import type { TableCustomFieldDefinition as CustomFieldDefinition } from "@repo/design-system/components/ui/table-add-field-dialog";
import {
  CalendarIcon,
  ChevronRightIcon,
  CircleDotDashedIcon,
  FolderIcon,
  GitBranchIcon,
  LinkIcon,
  TagIcon,
  UserRoundIcon,
  UsersRoundIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import {
  genericArtifactStatusDefaultForRoot,
  genericArtifactStatusOptions,
} from "../../generic-artifact-status";
import type { ArtifactStatus, GenericArtifact } from "../fixtures";
import {
  type ArtifactCreationConfig,
  type ArtifactCreationField,
  type ArtifactCreationSubmissionOptions,
  type ArtifactCreationValues,
  artifactKindForCreation,
  genericArtifactDefaultStatus,
} from "./artifact-creation";
import { ArtifactCreationStatusPicker } from "./artifact-creation-status-picker";
import { ArtifactTypeIcons, GenericArtifactIcon } from "./artifact-icons";
import { EDITABLE_OWNERS } from "./artifact-list-owners";

type CreationValue = string | number | readonly string[] | null;

const FieldId = {
  Collaborators: "creation:collaborators",
  LinkedArtifacts: "creation:linked-artifacts",
  Owner: "creation:owner",
  Project: "creation:project",
  Repository: "creation:repository",
  Status: "creation:status",
  Tags: "creation:tags",
} as const;

const PROJECT_OPTIONS = [
  "Artifact foundations",
  "Ottilie August Strategic Projects",
  "Platform Engineering",
];
const TAG_OPTIONS = ["Foundations", "Product", "Prototype", "Research", "UX"];

export function AddArtifactDialog({
  artifacts,
  config,
  customFields,
  initialStatus,
  onCreate,
  onOpenChange,
  open,
}: {
  artifacts: readonly GenericArtifact[];
  config: ArtifactCreationConfig;
  customFields: readonly CustomFieldDefinition[];
  initialStatus?: ArtifactStatus | null;
  onCreate: (
    values: ArtifactCreationValues,
    options?: ArtifactCreationSubmissionOptions
  ) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) {
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [owner, setOwner] = useState("Ottilie Eastwick");
  const [status, setStatus] = useState<ArtifactStatus>(() =>
    genericArtifactDefaultStatus(config.kind)
  );
  const [project, setProject] = useState(
    config.defaultProject ?? "Artifact foundations"
  );
  const [repository, setRepository] = useState("closedloop-ai");
  const [collaborators, setCollaborators] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [linkedArtifacts, setLinkedArtifacts] = useState<string[]>([]);
  const [customValues, setCustomValues] = useState<
    Record<string, CreationValue>
  >({});
  const [createMore, setCreateMore] = useState(false);
  const [attachments, setAttachments] = useState<string[]>([]);
  const effectiveKind = artifactKindForCreation(config, customValues);
  const statusOptions = genericArtifactStatusOptions(effectiveKind);
  const creationFields = [
    ...(config.fields ?? []),
    ...customFields.map((field) =>
      customFieldToCreationField(field, artifacts)
    ),
  ];
  const Icon =
    config.noun === "artifact"
      ? GenericArtifactIcon
      : ArtifactTypeIcons[config.kind];

  useEffect(() => {
    if (open) {
      setStatus(
        initialStatus && statusOptions.includes(initialStatus)
          ? initialStatus
          : genericArtifactDefaultStatus(effectiveKind)
      );
    }
  }, [effectiveKind, initialStatus, open, statusOptions]);

  const reset = () => {
    setTitle("");
    setSummary("");
    setOwner("Ottilie Eastwick");
    setStatus(genericArtifactDefaultStatus(config.kind));
    setProject("Artifact foundations");
    setRepository("closedloop-ai");
    setCollaborators([]);
    setTags([]);
    setLinkedArtifacts([]);
    setCustomValues({});
    setCreateMore(false);
    setAttachments([]);
  };

  const values = (): ArtifactCreationValues => ({
    attachments,
    collaborators,
    customValues,
    linkedArtifacts,
    owner,
    project: project || null,
    repository: config.includeRepository ? repository || null : null,
    status,
    summary: summary.trim(),
    tags,
    title: title.trim(),
  });

  const create = () => {
    onCreate(values(), { openAfterCreate: !createMore });
    if (createMore) {
      const retainedProject = project;
      const retainedRepository = repository;
      reset();
      setProject(retainedProject);
      setRepository(retainedRepository);
      setCreateMore(true);
      return;
    }
    reset();
    onOpenChange(false);
  };

  const saveDraft = () => {
    onCreate(
      {
        ...values(),
        status:
          genericArtifactStatusDefaultForRoot(
            effectiveKind,
            ARTIFACT_STATUS_ROOT.Todo
          ) ?? genericArtifactDefaultStatus(effectiveKind),
        tags: tags.includes("Draft") ? tags : [...tags, "Draft"],
        title: title.trim() || `Untitled ${config.noun}`,
      },
      { draft: true, openAfterCreate: false }
    );
    reset();
    onOpenChange(false);
  };

  const schemaFields: CreationSchemaField[] = [
    {
      id: FieldId.Status,
      kind: "custom",
      label: "Status",
      placement: CreationFieldPlacement.Property,
      render: () => (
        <ArtifactCreationStatusPicker
          kind={effectiveKind}
          onChange={setStatus}
          status={status}
        />
      ),
    },
    ...creationFields
      .filter(
        (field) => field.type === "select" || field.type === "multi-select"
      )
      .map(choiceSchemaField),
    {
      icon: <UserRoundIcon />,
      id: FieldId.Owner,
      kind: "choice",
      label: "Owner",
      options: creationOptionsFromLabels(
        EDITABLE_OWNERS.map((person) => person.name)
      ),
      placement: CreationFieldPlacement.Property,
      searchLabel: "Assign owner…",
    },
    {
      icon: <FolderIcon />,
      id: FieldId.Project,
      kind: "choice",
      label: "Project",
      options: creationOptionsFromLabels(projectOptions(project)),
      placement: CreationFieldPlacement.Property,
      searchLabel: "Set project…",
    },
    {
      formatSelection: (selected) =>
        selected.map((option) => option.label).join(", "),
      icon: <TagIcon />,
      id: FieldId.Tags,
      kind: "choice",
      label: "Tags",
      multiple: true,
      options: creationOptionsFromLabels(TAG_OPTIONS),
      placement: CreationFieldPlacement.Property,
      searchLabel: "Add tags…",
    },
    {
      formatSelection: (selected) => `${selected.length} collaborators`,
      icon: <UsersRoundIcon />,
      id: FieldId.Collaborators,
      kind: "choice",
      label: "Collaborators",
      multiple: true,
      options: creationOptionsFromLabels(
        EDITABLE_OWNERS.map((person) => person.name).filter(
          (name) => name !== owner
        )
      ),
      placement: CreationFieldPlacement.Property,
      searchLabel: "Add collaborators…",
    },
    ...(config.includeRepository
      ? [
          {
            icon: <GitBranchIcon className="size-4 text-muted-foreground" />,
            id: FieldId.Repository,
            inputId: "creation-repository",
            kind: "text" as const,
            label: "Repository",
            placement: CreationFieldPlacement.Overflow,
          },
        ]
      : []),
    {
      formatSelection: (selected) => `${selected.length} linked artifacts`,
      icon: <LinkIcon />,
      id: FieldId.LinkedArtifacts,
      kind: "choice",
      label: "Linked artifacts",
      multiple: true,
      options: creationOptionsFromLabels(
        artifacts.map((artifact) => `${artifact.slug} ${artifact.title}`)
      ),
      placement: CreationFieldPlacement.Overflow,
      searchLabel: "Link artifacts…",
    },
    ...creationFields
      .filter(
        (field) => field.type !== "select" && field.type !== "multi-select"
      )
      .map(inputSchemaField),
  ];

  const ownValues: Record<string, CreationFieldValue> = {
    [FieldId.Collaborators]: collaborators,
    [FieldId.LinkedArtifacts]: linkedArtifacts,
    [FieldId.Owner]: owner,
    [FieldId.Project]: project,
    [FieldId.Repository]: repository,
    [FieldId.Tags]: tags,
  };

  const setValue = (fieldId: string, next: CreationFieldValue) => {
    const list = Array.isArray(next) ? [...next] : [];
    switch (fieldId) {
      case FieldId.Collaborators:
        setCollaborators(list);
        return;
      case FieldId.LinkedArtifacts:
        setLinkedArtifacts(list);
        return;
      case FieldId.Owner:
        setOwner(String(next ?? ""));
        return;
      case FieldId.Project:
        setProject(String(next ?? ""));
        return;
      case FieldId.Repository:
        setRepository(String(next ?? ""));
        return;
      case FieldId.Tags:
        setTags(list);
        return;
      default:
        setCustomValues((current) => ({ ...current, [fieldId]: next }));
    }
  };

  return (
    <ArtifactCreationDialog
      attachments={{ names: attachments, onChange: setAttachments }}
      body={summary}
      createMore={{ checked: createMore, onCheckedChange: setCreateMore }}
      headerActions={
        <Button onClick={saveDraft} size="sm" type="button" variant="outline">
          Save as draft
        </Button>
      }
      identity={
        <>
          <span className="flex size-8 items-center justify-center rounded-full border bg-muted/40">
            <Icon className="size-4" />
          </span>
          <span className="truncate">{capitalize(config.noun)}</span>
          <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate text-muted-foreground">
            New {config.noun}
          </span>
        </>
      }
      onBodyChange={setSummary}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          reset();
        }
        onOpenChange(nextOpen);
      }}
      onSubmit={create}
      onTitleChange={setTitle}
      onValueChange={setValue}
      open={open}
      schema={{
        description: config.description,
        fields: schemaFields,
        noun: config.noun,
      }}
      title={title}
      values={{ ...customValues, ...ownValues }}
    />
  );
}

function choiceSchemaField(field: ArtifactCreationField): CreationSchemaField {
  const options = creationOptionsFromLabels(field.options ?? []);
  if (field.id === ARTIFACT_TYPE_FIELD_ID) {
    return {
      ...artifactTypeCreationField({ options }),
      icon: fieldIcon(field),
    };
  }
  return {
    icon: fieldIcon(field),
    id: field.id,
    kind: "choice",
    label: field.label,
    multiple: field.type === "multi-select",
    options,
    placement: CreationFieldPlacement.Property,
    required: field.required,
    searchLabel: `Set ${field.label.toLowerCase()}…`,
  };
}

function inputSchemaField(field: ArtifactCreationField): CreationSchemaField {
  return {
    icon: fieldIcon(field),
    id: field.id,
    kind: inputKind(field),
    label: field.label,
    placement: CreationFieldPlacement.Overflow,
    placeholder: field.placeholder,
    required: field.required,
  };
}

function inputKind(
  field: ArtifactCreationField
): "date" | "number" | "text" | "textarea" {
  if (field.type === "date" || field.type === "number") {
    return field.type;
  }
  return field.type === "textarea" ? "textarea" : "text";
}

function fieldIcon(field: ArtifactCreationField): ReactNode {
  if (field.type === "date") {
    return <CalendarIcon />;
  }
  if (field.id.includes("owner") || field.id.includes("assignee")) {
    return <UserRoundIcon />;
  }
  if (field.id.includes("tag") || field.id.includes("label")) {
    return <TagIcon />;
  }
  return <CircleDotDashedIcon />;
}

function customFieldToCreationField(
  field: CustomFieldDefinition,
  artifacts: readonly GenericArtifact[]
): ArtifactCreationField {
  return {
    description: field.description,
    id: field.id,
    label: field.label,
    options:
      field.options ??
      (field.type.startsWith("Reference")
        ? artifacts.map((artifact) => artifact.slug)
        : undefined),
    type: customFieldCreationType(field),
  };
}

function customFieldCreationType(
  field: CustomFieldDefinition
): ArtifactCreationField["type"] {
  if (field.type === "Single-select") {
    return "select";
  }
  if (field.type === "Multi-select" || field.type === "Reference (multi)") {
    return "multi-select";
  }
  if (field.type === "Date") {
    return "date";
  }
  if (field.type === "Number" || field.type === "Time") {
    return "number";
  }
  return "text";
}

function projectOptions(selected: string): readonly string[] {
  return selected && !PROJECT_OPTIONS.includes(selected)
    ? [...PROJECT_OPTIONS, selected]
    : PROJECT_OPTIONS;
}
