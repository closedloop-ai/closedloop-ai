"use client";

import type { QueryClient } from "@tanstack/react-query";
import { useUndoKeybindings } from "../hooks/use-undo-keybindings";

export function UndoKeybindingLayer({
  extraQueryClients,
}: Readonly<{ extraQueryClients?: readonly QueryClient[] }>) {
  useUndoKeybindings(extraQueryClients);
  return null;
}
