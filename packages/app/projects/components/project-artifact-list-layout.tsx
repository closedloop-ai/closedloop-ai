"use client";

import {
  GridTableListSurfaceBandChrome,
  GridTableListSurfaceRootChrome,
  GridTableListSurfaceScrollChrome,
} from "@repo/design-system/components/ui/grid-table-list-surface";
import type { ReactNode } from "react";
import type {
  ArtifactListHostRendering,
  ArtifactListShellController,
} from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { ArtifactListToolbar } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-toolbar";
import { ListSurface } from "../../shared/components/list-surface/list-surface";

export function ProjectListLayout({
  board,
  controller,
  host,
  list,
}: Readonly<{
  board: ReactNode;
  controller: ArtifactListShellController;
  host: ArtifactListHostRendering;
  list: ReactNode;
}>) {
  if (controller.layout !== "board") {
    return list;
  }
  return (
    <ListSurface
      capabilities={{
        board: { active: true, content: board },
        frame: {
          className: "overflow-auto",
          rootChrome: GridTableListSurfaceRootChrome.Plain,
          scrollChrome: GridTableListSurfaceScrollChrome.Contents,
          toolbarChrome: GridTableListSurfaceBandChrome.Bare,
        },
        scroll: { testId: null },
        table: null,
        toolbar: <ArtifactListToolbar controller={{ ...controller, host }} />,
      }}
    />
  );
}
