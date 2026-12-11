import type { ContactFormCopy } from "@repo/app/marketing/contact/components/contact-form";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@repo/design-system/components/ui/card";
import en from "@repo/internationalization/dictionaries/en.json" with {
  type: "json",
};
import { Check } from "lucide-react";
import type { Metadata } from "next";
import { createPageMetadata } from "@/lib/site";
import { ContactFormPanel } from "./components/contact-form-panel";
import { CONTACT_STATE_COPY } from "./contact-state-copy";

const { meta, hero } = en.web.contact;

export const generateMetadata = (): Metadata =>
  createPageMetadata(meta.title, meta.description, "/contact");

const ContactPage = () => {
  const copy: ContactFormCopy = {
    ...CONTACT_STATE_COPY,
    submitLabel: hero.form.cta,
  };

  return (
    <div className="mx-auto grid w-full max-w-6xl items-start gap-10 px-6 py-12 md:px-10 lg:grid-cols-2">
      <div className="flex flex-col gap-6">
        <div className="space-y-3">
          <h1 className="font-semibold text-4xl tracking-tight">
            {meta.title}
          </h1>
          <p className="max-w-xl text-muted-foreground">{meta.description}</p>
        </div>
        <ul className="flex flex-col gap-6">
          {hero.benefits.map((benefit) => (
            <li className="flex items-start gap-4" key={benefit.title}>
              <Check aria-hidden="true" className="mt-1 size-4 text-primary" />
              <div className="flex flex-col gap-1">
                <p className="font-medium">{benefit.title}</p>
                <p className="text-muted-foreground text-sm">
                  {benefit.description}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>{hero.form.title}</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ContactFormPanel copy={copy} />
        </CardContent>
      </Card>
    </div>
  );
};

export default ContactPage;
