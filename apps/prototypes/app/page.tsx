import { Button } from "@repo/design-system/components/ui/button";
import { BlocksIcon, PaintbrushIcon } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { brandMarkSrc } from "@/lib/brand-mark";

const UxLibraryIndexPage = () => (
  <main className="mx-auto max-w-7xl px-6 py-10">
    <header className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <Image
          alt=""
          className="size-6"
          height={24}
          src={brandMarkSrc}
          width={24}
        />
        <h1 className="font-semibold text-2xl tracking-tight">
          Closedloop UX Library
        </h1>
      </div>
      <div className="flex w-fit gap-2">
        <Button asChild variant="outline">
          <Link href="/style-lab">
            <PaintbrushIcon />
            Style Lab
          </Link>
        </Button>
        <Button asChild variant="outline">
          <a href="/storybook">
            <BlocksIcon />
            Storybook
          </a>
        </Button>
      </div>
    </header>
  </main>
);

export default UxLibraryIndexPage;
