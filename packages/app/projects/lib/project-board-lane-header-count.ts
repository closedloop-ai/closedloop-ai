import type { ProjectArtifactBoardLanePage } from "@repo/api/src/types/project-artifact-board-page";
import { projectBoardSharedStatusRootFromRaw } from "../components/project-artifact-board-model";

export function projectBoardSharedStatusLaneCounts(
  lanes: readonly ProjectBoardHeaderCountLane[]
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const lane of lanes) {
    const root = projectBoardSharedStatusRootFromRaw(lane.id);
    counts.set(
      root,
      (counts.get(root) ?? 0) + projectBoardLaneHeaderCount(lane)
    );
  }
  return counts;
}

type ProjectBoardHeaderCountLane = Pick<
  ProjectArtifactBoardLanePage,
  "count" | "id" | "representedCount"
>;

export function projectBoardLaneHeaderCount(lane: ProjectBoardHeaderCountLane) {
  return lane.count === 0 ? 0 : (lane.representedCount ?? lane.count);
}
