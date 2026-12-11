import {
  type ArtifactPrioritySupport,
  ArtifactPriorityVariant,
} from "@repo/app/shared/lib/artifact-priority-ownership";
import { DEFAULT_PRIORITY } from "@repo/app/shared/lib/priority-constants";

export const ArtifactPriorityLabelMode = {
  Always: "always",
  Never: "never",
  WhenSignificant: "when-significant",
} as const;
export type ArtifactPriorityLabelMode =
  (typeof ArtifactPriorityLabelMode)[keyof typeof ArtifactPriorityLabelMode];

export const ArtifactPriorityShell = {
  Badge: "badge",
  Cell: "cell",
  Inline: "inline",
} as const;
export type ArtifactPriorityShell =
  (typeof ArtifactPriorityShell)[keyof typeof ArtifactPriorityShell];

export type ArtifactPriorityVariantSpec = Readonly<{
  glyph: boolean;
  label: ArtifactPriorityLabelMode;
  shell: ArtifactPriorityShell;
}>;

export const ARTIFACT_PRIORITY_VARIANT_SPEC: Readonly<
  Record<ArtifactPriorityVariant, ArtifactPriorityVariantSpec>
> = {
  [ArtifactPriorityVariant.IconOnly]: {
    glyph: true,
    label: ArtifactPriorityLabelMode.Never,
    shell: ArtifactPriorityShell.Inline,
  },
  [ArtifactPriorityVariant.Label]: {
    glyph: true,
    label: ArtifactPriorityLabelMode.Always,
    shell: ArtifactPriorityShell.Cell,
  },
  [ArtifactPriorityVariant.Badge]: {
    glyph: false,
    label: ArtifactPriorityLabelMode.Always,
    shell: ArtifactPriorityShell.Badge,
  },
  [ArtifactPriorityVariant.CompactCell]: {
    glyph: true,
    label: ArtifactPriorityLabelMode.WhenSignificant,
    shell: ArtifactPriorityShell.Cell,
  },
  [ArtifactPriorityVariant.Editor]: {
    glyph: true,
    label: ArtifactPriorityLabelMode.WhenSignificant,
    shell: ArtifactPriorityShell.Cell,
  },
  [ArtifactPriorityVariant.Filter]: {
    glyph: true,
    label: ArtifactPriorityLabelMode.Never,
    shell: ArtifactPriorityShell.Inline,
  },
  [ArtifactPriorityVariant.BulkAction]: {
    glyph: true,
    label: ArtifactPriorityLabelMode.Always,
    shell: ArtifactPriorityShell.Inline,
  },
  [ArtifactPriorityVariant.BoardCard]: {
    glyph: false,
    label: ArtifactPriorityLabelMode.Always,
    shell: ArtifactPriorityShell.Inline,
  },
  [ArtifactPriorityVariant.DetailField]: {
    glyph: true,
    label: ArtifactPriorityLabelMode.Always,
    shell: ArtifactPriorityShell.Inline,
  },
};

export type ArtifactPriorityGeometry = Readonly<{
  wrap: string;
  glyphBox: string;
  text: string;
}>;

export const ARTIFACT_PRIORITY_GEOMETRY: Readonly<
  Record<ArtifactPriorityShell, ArtifactPriorityGeometry>
> = {
  [ArtifactPriorityShell.Badge]: {
    wrap: "gap-2 text-sm",
    glyphBox: "",
    text: "text-muted-foreground",
  },
  [ArtifactPriorityShell.Cell]: {
    wrap: "gap-0 text-xs",
    glyphBox: "p-2",
    text: "font-medium text-muted-foreground text-xs",
  },
  [ArtifactPriorityShell.Inline]: {
    wrap: "gap-2 text-sm",
    glyphBox: "",
    text: "",
  },
};

export function showsArtifactPriorityLabel(
  variant: ArtifactPriorityVariant,
  priority: string
): boolean {
  const { label } = ARTIFACT_PRIORITY_VARIANT_SPEC[variant];
  if (label === ArtifactPriorityLabelMode.Never) {
    return false;
  }
  if (label === ArtifactPriorityLabelMode.Always) {
    return true;
  }
  return priority !== DEFAULT_PRIORITY;
}

export function allowsArtifactPriorityUnset(
  support: ArtifactPrioritySupport
): boolean {
  return support.supported && support.allowsUnset;
}

export function paintsArtifactPriorityAbsentLabel(
  variant: ArtifactPriorityVariant
): boolean {
  const { label, shell } = ARTIFACT_PRIORITY_VARIANT_SPEC[variant];
  return (
    label === ArtifactPriorityLabelMode.Always &&
    shell !== ArtifactPriorityShell.Cell
  );
}
