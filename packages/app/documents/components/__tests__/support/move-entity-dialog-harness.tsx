import { ArtifactType } from "@repo/api/src/types/artifact";
import { createWrapperWithClient } from "@repo/app/shared/test-utils";
import { QueryClient } from "@tanstack/react-query";
import { type RenderResult, render, screen } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";

/** Shared by the MoveEntityDialog suites: projects, mounting and receipts. */
export const PROJECT_PICKER_NAME = "Select destination project";

export const PROJECTS = [
  { id: "p-alpha", name: "Alpha" },
  { id: "p-beta", name: "Beta" },
  { id: "p-gamma", name: "Gamma" },
];

export function renderDialog(ui: ReactNode): RenderResult {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  // A wrapper, not a parent element, so a rerender keeps the client.
  return render(ui, { wrapper: createWrapperWithClient(queryClient) });
}

export async function openPicker(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("combobox", { name: PROJECT_PICKER_NAME }));
}

export async function pickProject(
  user: ReturnType<typeof userEvent.setup>,
  name: string
) {
  await openPicker(user);
  await user.click(await screen.findByRole("option", { name }));
}

/**
 * The route's real receipt (`BatchMoveArtifactsResult`). The hook now reads it
 * to drive invalidation (ISS-9578), so a fixture that answers with anything
 * else is not exercising the production path.
 */
export function movedReceipt(artifactId: string) {
  return { movedArtifacts: [{ id: artifactId, type: ArtifactType.Document }] };
}

/**
 * ISS-14191: what a server that honors `additionalArtifactIds` answers. Only
 * the selected roots are listed; a selected child inside a root's subtree is in
 * `movedArtifacts` alone.
 */
export function selectionReceipt(
  movedRootIds: string[],
  notFoundArtifactIds: string[] = [],
  movedChildIds: string[] = []
) {
  return {
    movedArtifacts: [...movedRootIds, ...movedChildIds].map((id) => ({
      id,
      type: ArtifactType.Document,
    })),
    movedRootIds,
    notFoundArtifactIds,
  };
}

export function moveButton() {
  return screen.getByRole("button", { name: "Move" });
}
