// @vitest-environment jsdom

import { CONTACT_FORM_FIELD_ORDER } from "@repo/app/marketing/contact/lib/contact-form-schema";
import de from "@repo/internationalization/dictionaries/de.json" with {
  type: "json",
};
import en from "@repo/internationalization/dictionaries/en.json" with {
  type: "json",
};
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONTACT_ENDPOINT,
  ContactFormPanel,
} from "@/app/[locale]/(site)/contact/components/contact-form-panel";
import { CONTACT_STATE_COPY } from "@/app/[locale]/(site)/contact/contact-state-copy";
import ContactPage, {
  generateMetadata,
} from "@/app/[locale]/(site)/contact/page";

const contact = en.web.contact;
const COPY = { ...CONTACT_STATE_COPY, submitLabel: contact.hero.form.cta };

const fetchMock = vi.fn<typeof fetch>();

const FILLED: Record<string, string> = {
  "First name": "Ada",
  "Last name": "Lovelace",
  Email: "ada@example.test",
  Company: "Analytical Engines",
  "Number of engineers": "12",
  Message: "Hello",
};

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const renderFilled = (overrides: Record<string, string> = {}) => {
  render(<ContactFormPanel copy={COPY} />);
  for (const [label, value] of Object.entries({ ...FILLED, ...overrides })) {
    type(label, value);
  }
  fireEvent.click(screen.getByRole("button", { name: COPY.submitLabel }));
};

describe("/contact page", () => {
  it("renders the dictionary heading, benefits, form title and every field", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(ContactPage());
    const page = within(host);

    expect(page.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(page.getByRole("heading", { level: 1 }).textContent).toBe(
      contact.meta.title
    );
    expect(page.getByText(contact.meta.description)).not.toBeNull();
    for (const benefit of contact.hero.benefits) {
      expect(page.getByText(benefit.title)).not.toBeNull();
      expect(page.getByText(benefit.description)).not.toBeNull();
    }
    expect(
      page.getByRole("heading", { level: 2, name: contact.hero.form.title })
    ).not.toBeNull();
    expect(
      page.getByRole("button", { name: contact.hero.form.cta })
    ).not.toBeNull();
    for (const name of CONTACT_FORM_FIELD_ORDER) {
      expect(host.querySelector(`[name="${name}"]`)).not.toBeNull();
    }
  });

  it("serves the English heading under every locale, not a translation", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(ContactPage());
    const heading = within(host).getByRole("heading", { level: 1 });

    expect(de.web.contact.meta.title).not.toBe(contact.meta.title);
    expect(heading.textContent).toBe(contact.meta.title);
  });

  it("takes its metadata from the dictionary at the /contact path", () => {
    const metadata = generateMetadata();

    expect(metadata.description).toBe(contact.meta.description);
    expect(metadata.openGraph?.url).toBe("/contact");
  });
});

describe("ContactFormPanel", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    cleanup();
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it("posts the schema's shape as JSON to the contact route and confirms on 204", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));

    renderFilled();

    expect(await screen.findByText(COPY.sentTitle)).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe(CONTACT_ENDPOINT);
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("content-type")).toBe(
      "application/json"
    );
    expect(JSON.parse(String(init?.body))).toEqual({
      firstName: "Ada",
      lastName: "Lovelace",
      email: "ada@example.test",
      company: "Analytical Engines",
      engineerCount: 12,
      message: "Hello",
    });
    expect(screen.queryByText(COPY.errorTitle)).toBeNull();
  });

  it.each([400, 502])(
    "shows the failure state, not the confirmation, when the route answers %i",
    async (status) => {
      fetchMock.mockResolvedValue(new Response(null, { status }));

      renderFilled();

      expect(await screen.findByText(COPY.errorTitle)).not.toBeNull();
      expect(screen.queryByText(COPY.sentTitle)).toBeNull();
    }
  );

  it("shows the failure state when the request never reaches the route", async () => {
    fetchMock.mockRejectedValue(new TypeError("network down"));

    renderFilled();

    expect(await screen.findByText(COPY.errorTitle)).not.toBeNull();
  });

  it("does not post while a field fails native validation", async () => {
    renderFilled({ "Number of engineers": "3.5" });

    const engineerCount = screen.getByLabelText("Number of engineers");
    expect(engineerCount).toBeInstanceOf(HTMLInputElement);
    expect((engineerCount as HTMLInputElement).validity.valid).toBe(false);
    await waitFor(() => expect(fetchMock).not.toHaveBeenCalled());
    expect(
      screen.getByRole("button", { name: COPY.submitLabel })
    ).not.toBeNull();
  });
});
