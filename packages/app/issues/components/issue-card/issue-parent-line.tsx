import { Link } from "@repo/navigation/link";

export type IssueParent = Readonly<{
  slug: string;
  title: string;
  href: string | null;
}>;

export function IssueParentLine({ parent }: Readonly<{ parent: IssueParent }>) {
  const name = (
    <>
      <span className="font-mono text-xs">{parent.slug}</span>{" "}
      <span className="text-foreground">{parent.title}</span>
    </>
  );
  return (
    <p className="text-muted-foreground text-sm">
      Sub-issue of{" "}
      {parent.href ? (
        <Link className="hover:underline" href={parent.href}>
          {name}
        </Link>
      ) : (
        <span>{name}</span>
      )}
    </p>
  );
}
