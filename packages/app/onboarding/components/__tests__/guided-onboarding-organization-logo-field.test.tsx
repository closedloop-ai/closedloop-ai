import { ORGANIZATION_LOGO_MAX_SIZE_BYTES } from "@repo/api/src/types/desktop-bootstrap";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GuidedOnboardingOrganizationLogoField,
  ORGANIZATION_LOGO_TOO_LARGE_MESSAGE,
  validateOrganizationLogoFile,
} from "../guided-onboarding-organization-logo-field";

afterEach(cleanup);

const LOGO_BUTTON = /organization logo/;

type Props = Parameters<typeof GuidedOnboardingOrganizationLogoField>[0];

function renderField(overrides: Partial<Props> = {}) {
  const props: Props = {
    logoError: null,
    logoUploadAvailable: true,
    logoUploadConfirmed: false,
    logoUploading: false,
    onFileSelected: vi.fn(() => Promise.resolve()),
    stagedLogoFile: null,
    ...overrides,
  };
  render(<GuidedOnboardingOrganizationLogoField {...props} />);
  return props;
}

function imageFile(name = "logo.png", bytes = 4) {
  return new File([new Uint8Array(bytes)], name, { type: "image/png" });
}

function helper() {
  const describedBy = screen
    .getByRole("button", { name: LOGO_BUTTON })
    .getAttribute("aria-describedby");
  const node = describedBy ? document.getElementById(describedBy) : null;
  if (!node) {
    throw new Error("missing helper text node");
  }
  return node;
}

describe("validateOrganizationLogoFile", () => {
  it("rejects non-images, empty images and oversized images, and accepts a boundary-size image", () => {
    expect(
      validateOrganizationLogoFile(
        new File(["x"], "a.txt", { type: "text/plain" })
      )
    ).toBe("Choose an image file.");
    expect(validateOrganizationLogoFile(imageFile("a.png", 0))).toBe(
      "Choose an image file with content."
    );
    expect(
      validateOrganizationLogoFile(
        imageFile("a.png", ORGANIZATION_LOGO_MAX_SIZE_BYTES + 1)
      )
    ).toBe(ORGANIZATION_LOGO_TOO_LARGE_MESSAGE);
    expect(
      validateOrganizationLogoFile(
        imageFile("a.png", ORGANIZATION_LOGO_MAX_SIZE_BYTES)
      )
    ).toBeNull();
  });

  it("names the limit in MB", () => {
    expect(ORGANIZATION_LOGO_TOO_LARGE_MESSAGE).toBe(
      "Choose an image smaller than 10MB."
    );
  });
});

describe("GuidedOnboardingOrganizationLogoField", () => {
  it("offers Upload with the size hint when no logo exists", () => {
    renderField();
    expect(
      screen.getByRole("button", { name: "Upload organization logo" })
    ).toBeEnabled();
    expect(screen.getByRole("button", { name: "Upload" })).toBeEnabled();
    expect(helper().textContent).toBe("Recommended size 1:1, up to 10MB.");
    expect(helper()).not.toHaveAttribute("role");
  });

  it("disables both controls and says upload is unavailable", () => {
    renderField({ logoUploadAvailable: false });
    expect(
      screen.getByRole("button", { name: "Upload organization logo" })
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Upload" })).toBeDisabled();
    expect(screen.getByLabelText("Organization logo file")).toBeDisabled();
    expect(helper().textContent).toBe("Logo upload is not available yet.");
  });

  it("shows Uploading and disables controls while uploading", () => {
    renderField({ logoUploading: true });
    expect(screen.getByRole("button", { name: "Uploading" })).toBeDisabled();
    expect(screen.getByLabelText("Organization logo file")).toBeDisabled();
    expect(helper().textContent).toBe("Uploading logo...");
  });

  it("offers Replace once a logo upload is confirmed", () => {
    renderField({ logoUploadConfirmed: true });
    expect(
      screen.getByRole("button", { name: "Replace organization logo" })
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Replace" })).toBeTruthy();
    expect(helper().textContent).toBe("Logo uploaded.");
  });

  it("offers Replace when the host passes a logo node and renders that node", () => {
    renderField({ newOrganizationLogo: <span>LOGO-NODE</span> });
    expect(
      screen.getByRole("button", { name: "Replace organization logo" })
    ).toBeTruthy();
    expect(screen.getByText("LOGO-NODE")).toBeTruthy();
  });

  it("says a staged file uploads after creation, and the error outranks it as an alert", () => {
    const staged = imageFile("brand.png");
    renderField({ stagedLogoFile: staged });
    expect(helper().textContent).toBe(
      "brand.png will upload after the organization is created."
    );
    expect(
      screen.getByRole("button", { name: "Replace organization logo" })
    ).toBeTruthy();
    cleanup();
    renderField({
      logoError: "Too big",
      logoUploading: true,
      stagedLogoFile: staged,
    });
    expect(screen.getByRole("alert").textContent).toBe("Too big");
  });

  it("hands the chosen file to the host and ignores an empty selection", async () => {
    const props = renderField();
    const input = screen.getByLabelText("Organization logo file");
    const file = imageFile();
    fireEvent.change(input, { target: { files: [file] } });
    await waitFor(() =>
      expect(props.onFileSelected).toHaveBeenCalledWith(file)
    );
    fireEvent.change(input, { target: { files: [] } });
    expect(props.onFileSelected).toHaveBeenCalledTimes(1);
  });

  it("opens the file picker from either control", () => {
    renderField();
    const input = screen.getByLabelText("Organization logo file");
    const click = vi.spyOn(input, "click");
    fireEvent.click(
      screen.getByRole("button", { name: "Upload organization logo" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    expect(click).toHaveBeenCalledTimes(2);
  });
});
