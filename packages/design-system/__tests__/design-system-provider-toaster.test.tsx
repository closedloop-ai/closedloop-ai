import { render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { describe, expect, it } from "vitest";
import { toast } from "../components/ui/sonner";
import { DesignSystemProvider } from "../index";

const MOUNT_TOAST_MESSAGE = "Toast fired on mount";

function ToastsOnMount() {
  useEffect(() => {
    toast.error(MOUNT_TOAST_MESSAGE);
  }, []);
  return null;
}

describe("DesignSystemProvider", () => {
  it("shows a toast its children fire in their first mount effect", async () => {
    render(
      <DesignSystemProvider>
        <ToastsOnMount />
      </DesignSystemProvider>
    );

    expect(await screen.findByText(MOUNT_TOAST_MESSAGE)).toBeInTheDocument();
  });
});
