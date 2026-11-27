import { notFound } from "@/lib/router.jsx";
import { LEGAL, LEGAL_UPDATED } from "@/components/public/legal-content.js";
import { DataRequestForm } from "./data-request-form.jsx";

export default function LegalPage({ params }) {
  const { slug } = params;
  const page = LEGAL[slug];
  if (!page) notFound();
  return (
    <article className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-12">
      <p className="caption-4 text-muted">Last updated {LEGAL_UPDATED}</p>
      <h1 className="heading-3">{page.title}</h1>
      <p className="body-3">{page.intro}</p>
      {page.sections.map((s) => (
        <section key={s.h} className="flex flex-col gap-2">
          <h2 className="heading-6">{s.h}</h2>
          {s.p?.map((t) => (
            <p key={t} className="body-6">
              {t}
            </p>
          ))}
          {s.list ? (
            <ul className="flex list-disc flex-col gap-1 pl-6 body-6">
              {s.list.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          ) : null}
          {s.table ? (
            <table className="w-full">
              <tbody>
                {s.table.map(([k, v]) => (
                  <tr key={k} className="border-t border-border">
                    <th scope="row" className="py-2 pr-4 text-left align-top body-5">
                      {k}
                    </th>
                    <td className="py-2 body-6">{v}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </section>
      ))}
      {slug === "data-requests" ? <DataRequestForm /> : null}
      {slug === "privacy" || slug === "terms" ? (
        <p className="caption-5 text-muted">
          This text is an implementation checklist, not legal advice. A lawyer must review it before any real launch.
        </p>
      ) : null}
    </article>
  );
}
