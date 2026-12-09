export function ownerCompat(collaborators: readonly string[]): {
  owner?: string;
} {
  return collaborators.length > 0 ? { owner: collaborators[0] } : {};
}
