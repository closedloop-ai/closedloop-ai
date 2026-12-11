"use client";

import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useTheme } from "next-themes";
import type { ReactNode } from "react";
import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "./dropdown-menu";

type ThemeSubmenuProps = {
  contentClassName?: string;
  icon?: ReactNode;
  itemClassName?: string;
};

export function ThemeSubmenu({
  contentClassName,
  icon,
  itemClassName,
}: ThemeSubmenuProps) {
  const { theme, setTheme } = useTheme();

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className={itemClassName}>
        {icon === undefined ? <ThemeIcon theme={theme} /> : icon}
        Theme
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className={contentClassName}>
        <DropdownMenuRadioGroup
          onValueChange={setTheme}
          value={theme ?? "system"}
        >
          <DropdownMenuRadioItem className={itemClassName} value="light">
            <SunIcon className="size-4" />
            Light
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem className={itemClassName} value="dark">
            <MoonIcon className="size-4" />
            Dark
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem className={itemClassName} value="system">
            <MonitorIcon className="size-4" />
            System
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

function ThemeIcon({ theme }: { theme: string | undefined }) {
  if (theme === "dark") {
    return <MoonIcon className="size-4" />;
  }
  if (theme === "light") {
    return <SunIcon className="size-4" />;
  }
  return <MonitorIcon className="size-4" />;
}
