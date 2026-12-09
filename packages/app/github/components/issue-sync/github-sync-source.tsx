"use client";

import type { ExternalSyncRelationship } from "@repo/app/shared/components/comments/external-sync-contract";
import { ExternalSyncIndicator } from "@repo/app/shared/components/comments/external-sync-indicator";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { cn } from "@repo/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import type { ReactNode } from "react";

export function GitHubSyncSource({
  relationship,
  repository,
  projects,
  projectsComplete,
  projectsStatus,
  children,
  status,
}: GitHubSyncSourceProps) {
  return (
    <section aria-label="GitHub source" className="min-w-0 space-y-3">
      {status ? (
        <div className="space-y-1 text-sm">
          <GitHubSyncSourceReference
            reference={{
              id: relationship.label,
              name: relationship.label,
              href: relationship.href,
            }}
          />
          <div className="text-muted-foreground">{status}</div>
        </div>
      ) : (
        <ExternalSyncIndicator relationship={relationship} />
      )}
      <dl className="space-y-2 text-sm">
        {repository ? (
          <div className="space-y-1">
            <dt className="text-muted-foreground">Repository</dt>
            <dd className="min-w-0">
              <GitHubSyncSourceReference reference={repository} />
            </dd>
          </div>
        ) : null}
        {projects ? (
          <div className="space-y-1">
            <dt className="text-muted-foreground">GitHub Projects</dt>
            <dd>
              {projects.length > 0 ? (
                <ul className="flex flex-wrap gap-x-3 gap-y-1">
                  {projects.map((project) => (
                    <li className="min-w-0" key={project.id}>
                      <GitHubSyncSourceReference reference={project} />
                    </li>
                  ))}
                </ul>
              ) : null}
              {projects.length === 0 && projectsComplete === true ? (
                <span className="text-muted-foreground">No project</span>
              ) : null}
              {projectsStatus ? (
                <div className="text-muted-foreground">{projectsStatus}</div>
              ) : null}
            </dd>
          </div>
        ) : null}
      </dl>
      {children}
    </section>
  );
}

export function GitHubSyncSourceReference({
  reference,
}: {
  reference: GitHubSyncReference;
}) {
  if (!reference.href) {
    return <span className="break-words">{reference.name}</span>;
  }
  if (reference.external === false) {
    return (
      <Link
        className={cn(
          "break-words rounded-sm underline underline-offset-2",
          CHIP_FOCUS_RING_CLASS
        )}
        href={reference.href}
      >
        {reference.name}
      </Link>
    );
  }
  return (
    <a
      className={cn(
        "break-words rounded-sm underline underline-offset-2",
        CHIP_FOCUS_RING_CLASS
      )}
      href={reference.href}
      rel="noreferrer"
      target="_blank"
    >
      {reference.name}
    </a>
  );
}

export type GitHubSyncReference = {
  id: string;
  name: string;
  href?: string;
  external?: boolean;
};

export type GitHubSyncSourceProps = {
  relationship: ExternalSyncRelationship;
  repository?: GitHubSyncReference;
  projects?: readonly GitHubSyncReference[];
  projectsComplete?: boolean;
  projectsStatus?: ReactNode;
  children?: ReactNode;
  status?: ReactNode;
};
