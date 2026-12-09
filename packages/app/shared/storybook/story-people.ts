export const STORY_PEOPLE = {
  amara: storyPerson("amara", "Amara", "Diallo"),
  daveth: storyPerson("daveth", "Daveth", "Reyes", "seed-avatars/dreyes.svg"),
  elena: storyPerson(
    "elena",
    "Elena",
    "Morales",
    "seed-avatars/elenamorales.svg"
  ),
  grace: storyPerson("grace", "Grace", "Chen"),
  kai: storyPerson("kai", "Kai", "Nakamura"),
  leila: storyPerson("leila", "Leila", "Haddad"),
  priya: storyPerson("priya", "Priya", "Raman"),
  samuel: storyPerson("samuel", "Samuel", "Adeyemi"),
  tomas: storyPerson(
    "tomas",
    "Tomas",
    "Lindqvist",
    "seed-avatars/tlindqvist.svg"
  ),
} as const;

export type StoryPerson = ReturnType<typeof storyPerson>;

function storyPerson(
  key: string,
  firstName: string,
  lastName: string,
  avatarUrl: string | null = null
) {
  return {
    avatarUrl,
    firstName,
    id: `user_${key}`,
    initials: `${firstName[0]}${lastName[0]}`,
    lastName,
    name: `${firstName} ${lastName}`,
  };
}
