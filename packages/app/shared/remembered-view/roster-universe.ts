import { type ListKey, rosterCoverage, rosterMember } from "./facet-list-field";
import {
  type RememberedUniverse,
  RememberedUniverseStatus,
} from "./remembered-view-field";

export type RememberedRoster<T> = {
  readonly facet: ListKey<T>;
  readonly needed: boolean;
  readonly ids: Iterable<string> | undefined;
};

export function rosterUniverse<T>(
  rosters: NoInfer<readonly RememberedRoster<T>[]>
): RememberedUniverse | undefined {
  const needed = rosters.filter((roster) => roster.needed);
  if (needed.length === 0) {
    return;
  }
  const members = new Set<string>();
  for (const { facet, ids } of needed) {
    if (ids !== undefined) {
      members.add(rosterCoverage<T>(facet));
      for (const id of ids) {
        members.add(rosterMember<T>(facet, id));
      }
    }
  }
  return {
    members,
    status: needed.every((roster) => roster.ids !== undefined)
      ? RememberedUniverseStatus.Complete
      : RememberedUniverseStatus.Pending,
  };
}
