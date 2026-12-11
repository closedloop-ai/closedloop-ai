import { expect, test } from "@playwright/test";
import { launchDesktopApp } from "./helpers/desktop-app";

const ALLOWED_AVATAR_URL = "https://img.clerk.com/e2e-iss-10402-avatar.png";
const BLOCKED_IMAGE_URL = "https://avatars.iss-10402.invalid/control.png";

const CSP_VIOLATION_TIMEOUT_MS = 15_000;

type ImageCspProbe = {
  violations: { blockedURI: string; effectiveDirective: string }[];
  controlFired: boolean;
};

test.describe("desktop CSP: remote image origins (ISS-10402)", () => {
  test("Chromium admits the Clerk avatar host and blocks every other remote image origin", async () => {
    const { page, pageErrors, cleanup } = await launchDesktopApp({
      userDataPrefix: "desktop-e2e-csp-avatar-",
    });
    try {
      const probe = await page.evaluate(
        async ({
          allowedUrl,
          blockedUrl,
          timeoutMs,
        }): Promise<ImageCspProbe> => {
          const violations: ImageCspProbe["violations"] = [];
          let resolveControl: () => void = () => {};
          const controlSeen = new Promise<void>((resolve) => {
            resolveControl = resolve;
          });
          const onViolation = (event: SecurityPolicyViolationEvent) => {
            violations.push({
              blockedURI: event.blockedURI,
              effectiveDirective:
                event.effectiveDirective || event.violatedDirective,
            });
            if (event.blockedURI.startsWith("https://avatars.iss-10402")) {
              resolveControl();
            }
          };
          document.addEventListener("securitypolicyviolation", onViolation);

          const appendImage = (src: string) => {
            const image = document.createElement("img");
            image.src = src;
            image.width = 1;
            image.height = 1;
            image.style.position = "fixed";
            image.style.opacity = "0";
            image.setAttribute("data-iss-10402-probe", "true");
            document.body.append(image);
            return image;
          };
          const allowedImage = appendImage(allowedUrl);
          const blockedImage = appendImage(blockedUrl);

          const timedOut = Symbol("timeout");
          const raced = await Promise.race([
            controlSeen.then(() => "fired" as const),
            new Promise((resolve) => setTimeout(resolve, timeoutMs)).then(
              () => timedOut
            ),
          ]);
          await new Promise((resolve) =>
            requestAnimationFrame(() => resolve(null))
          );

          document.removeEventListener("securitypolicyviolation", onViolation);
          allowedImage.remove();
          blockedImage.remove();
          return { controlFired: raced === "fired", violations };
        },
        {
          allowedUrl: ALLOWED_AVATAR_URL,
          blockedUrl: BLOCKED_IMAGE_URL,
          timeoutMs: CSP_VIOLATION_TIMEOUT_MS,
        }
      );

      expect(
        probe.controlFired,
        `the disallowed origin ${BLOCKED_IMAGE_URL} must raise a CSP violation; saw ${JSON.stringify(probe.violations)}`
      ).toBe(true);
      expect(
        probe.violations.map((violation) => violation.effectiveDirective)
      ).toContain("img-src");

      expect(
        probe.violations.filter((violation) =>
          violation.blockedURI.startsWith("https://img.clerk.com")
        ),
        "the Clerk avatar host must not be blocked by the packaged policy"
      ).toEqual([]);

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  });
});
