export const ARCHIVED_PROJECTS_EMPTY_COPY = {
  description: "Archived projects will appear here.",
  title: "No archived projects",
} as const;

export const ARCHIVED_PROJECTS_HEADING = "Archived Projects";

export const PROJECTS_HEADING = "Projects";

export function projectIndexHeading(archived: boolean): string {
  return archived ? ARCHIVED_PROJECTS_HEADING : PROJECTS_HEADING;
}
