import { Narrow } from "@/components/public/site.jsx";
import { ContactForm } from "./contact-form.jsx";

export default function ContactPage() {
  return (
    <Narrow
      title="Contact us"
      description="Questions about SAARVYN, the demo or your data. We reply within one working day."
    >
      <div className="card p-6">
        <ContactForm />
      </div>
    </Narrow>
  );
}
