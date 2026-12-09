type NamedUser = {
  firstName: string | null;
  lastName: string | null;
};

export function formatUserFullName(user: NamedUser): string {
  return [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
}

export function displayUserName(user: NamedUser & { email: string }): string {
  return formatUserFullName(user) || user.email;
}
