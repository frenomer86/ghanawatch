import { getTranslations } from "next-intl/server";
import { ArrowRight } from "lucide-react";
import { Link } from "@/i18n/navigation";
import type { AskAnswer, Finding } from "@/lib/ask/types";
import type { Locale } from "@/lib/domain/types";

const isApi = (href: string) => href.startsWith("/api/");

function FindingBlock({ f }: { f: Finding }) {
  return (
    <section className="border-t pt-5">
      <h2 className="font-heading text-lg font-semibold">{f.title}</h2>
      <p className="mt-1 max-w-3xl">{f.text}</p>
      {f.figures.length > 0 && (
        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
          {f.figures.map((g) => (
            <div key={g.label} className="border-t-2 border-foreground/80 pt-2">
              <dt className="text-sm text-muted-foreground">{g.label}</dt>
              <dd className="mt-0.5 text-lg font-semibold leading-tight tabular-nums">{g.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {f.items.length > 0 && (
        <ul className="mt-4 divide-y border-y">
          {f.items.map((it) => (
            <li key={it.href} className="py-2">
              <Link href={it.href} className="font-medium text-link underline-offset-2 hover:underline">
                {it.title}
              </Link>
              <span className="ml-2 text-sm text-muted-foreground">{it.meta}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        {f.links.map((l) =>
          isApi(l.href) ? (
            <a key={l.href} href={l.href} className="inline-flex items-center gap-1 text-link underline-offset-2 hover:underline">
              {l.label}
              <ArrowRight className="size-3.5" aria-hidden />
            </a>
          ) : (
            <Link key={l.href} href={l.href} className="inline-flex items-center gap-1 text-link underline-offset-2 hover:underline">
              {l.label}
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          ),
        )}
        <span className="text-muted-foreground">{f.source}</span>
      </p>
    </section>
  );
}

/** An answer: the plain-words reply, each finding with its figures and records, and how it was reached. */
export async function AskResult({ answer, locale }: { answer: AskAnswer; locale: Locale }) {
  const t = await getTranslations({ locale, namespace: "ask" });
  const u = answer.understood;
  return (
    <article aria-live="polite">
      {u && (
        <p className="text-sm text-muted-foreground">
          {t("about", { place: u.place.name, period: u.period.label })}
          {u.place.districtName && u.place.kind !== "district" ? ` · ${u.place.districtName}` : ""}
        </p>
      )}
      <p className="mt-2 max-w-3xl font-heading text-xl leading-snug sm:text-2xl">{answer.answer || t("noAnswer")}</p>
      {answer.hint && <p className="mt-3 max-w-3xl rounded border-l-4 border-laterite-600 bg-muted/50 px-4 py-2 text-sm">{answer.hint}</p>}
      {u && u.alternatives.length > 0 && (
        <p className="mt-3 text-sm">
          {t("alsoCalled", { place: u.place.name })}{" "}
          {u.alternatives.map((a, i) => (
            <span key={`${a.lat},${a.lon}`}>
              {i > 0 && ", "}
              <Link href={`/ask?q=${encodeURIComponent(`${answer.question.replace(/\s+at\s+-?\d.*$/, "")} at ${a.lat.toFixed(3)}, ${a.lon.toFixed(3)}`)}`} className="text-link underline-offset-2 hover:underline">
                {a.name} ({t(`kind.${a.kind}`)})
              </Link>
            </span>
          ))}
        </p>
      )}
      <div className="mt-8 space-y-6">
        {answer.findings.map((f) => (
          <FindingBlock key={f.topic} f={f} />
        ))}
      </div>
      <details className="mt-8 border-t pt-4 text-sm">
        <summary className="cursor-pointer font-medium">{t("how")}</summary>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-muted-foreground">
          {answer.steps.map((s, i) => (
            <li key={i}>
              <span className="font-medium text-foreground">{s.what}.</span> {s.detail}
            </li>
          ))}
        </ol>
      </details>
    </article>
  );
}
