"use client";

import { ArtifactType } from "@repo/api/src/types/artifact";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import { Link } from "@repo/navigation/link";
import type { ReactNode } from "react";
import { useProjectArtifactHref } from "../hooks/use-project-nav-origin";
import type { projectArtifactParents } from "../lib/project-artifact-list-helpers";

export function ProjectArtifactTitle({
  title,
  href,
  external = false,
  lead,
}: {
  title: string;
  href?: string;
  external?: boolean;
  lead?: ReactNode;
}) {
  const className = lead
    ? "block min-w-0 max-w-full text-sm"
    : "block min-w-0 truncate text-sm";
  if (href && external) {
    return (
      <a
        className={className}
        href={href}
        rel="noopener noreferrer"
        target="_blank"
      >
        {lead ?? title}
      </a>
    );
  }
  if (href) {
    return (
      <Link className={className} href={href}>
        {lead ?? title}
      </Link>
    );
  }
  return <span className={className}>{lead ?? title}</span>;
}

export function ProjectArtifactParents({
  parents,
}: {
  parents: ReturnType<typeof projectArtifactParents>;
}) {
  const artifactHref = useProjectArtifactHref();
  if (parents.length === 0) {
    return <GridEmptyValue />;
  }
  return (
    <span className="flex min-w-0 gap-2">
      {parents.map((parent) => (
        <ProjectArtifactTitle
          external={parent.type === ArtifactType.Deployment}
          href={artifactHref(parent)}
          key={parent.id}
          title={parent.name}
        />
      ))}
    </span>
  );
}
