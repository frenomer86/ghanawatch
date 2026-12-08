import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { resolveLocale } from "@/i18n/locale";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/lib/domain/types";
import { answerQuestion } from "@/lib/server/ask";
import { AskForm } from "@/components/ask/ask-form";
import { AskResult } from "@/components/ask/ask-result";
import { AppShell } from "@/components/layout/app-shell";
import { Skeleton } from "@/components/ui/skeleton";

export async function generateMetadata({ params }: PageProps<"/[locale]/ask">): Promise<Metadata> {
  const locale = resolveLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "ask" });
  return { title: t("title"), description: t("intro") };
}

const EXAMPLES = ["What is happening in Obuasi?", "Any galamsey in Atewa forest since 2024?", "Is the air bad in Tamale today?", "How has Kyebi changed over the years?", "Fires in the Northern Region in the last month", "How full is the Weija dam?"];

/** Ask GhanaWatch: a question in plain words, answered from the record with the evidence beside it. */
export default async function AskPage({ params, searchParams }: PageProps<"/[locale]/ask">) {
  const locale = resolveLocale((await params).locale);
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "ask" });
  return (
    <AppShell>
      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <p className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{t("kicker")}</p>
        <h1 className="mt-1 font-heading text-3xl font-semibold">{t("title")}</h1>
        <p className="mt-2 max-w-3xl text-muted-foreground">{t("intro")}</p>
        <Suspense fallback={<Skeleton className="mt-6 h-14 w-full" />}>
          <Asked searchParams={searchParams} locale={locale} />
        </Suspense>
        <p className="mt-10 max-w-3xl border-t pt-4 text-sm text-muted-foreground">{t("method")}</p>
      </div>
    </AppShell>
  );
}

async function Asked({ searchParams, locale }: { searchParams: PageProps<"/[locale]/ask">["searchParams"]; locale: Locale }) {
  const sp = await searchParams;
  const raw = Array.isArray(sp.q) ? sp.q[0] : sp.q;
  const q = (raw ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  const t = await getTranslations({ locale, namespace: "ask" });
  const action = locale === "en" ? "/ask" : `/${locale}/ask`;
  return (
    <>
      <div className="mt-6">
        <AskForm action={action} defaultValue={q} label={t("label")} placeholder={t("placeholder")} submit={t("submit")} />
      </div>
      {q.length >= 3 ? (
        <div className="mt-8">
          <Suspense key={q} fallback={<Loading text={t("working")} />}>
            <Answered q={q} locale={locale} />
          </Suspense>
        </div>
      ) : (
        <div className="mt-6">
          <p className="text-sm font-medium">{t("try")}</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {EXAMPLES.map((e) => (
              <li key={e}>
                <Link href={`/ask?q=${encodeURIComponent(e)}`} className="inline-block rounded border px-3 py-1.5 text-sm hover:bg-muted">
                  {e}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function Loading({ text }: { text: string }) {
  return (
    <div aria-busy="true">
      <p className="text-muted-foreground">{text}</p>
      <Skeleton className="mt-3 h-24 w-full" />
    </div>
  );
}

async function Answered({ q, locale }: { q: string; locale: Locale }) {
  const t = await getTranslations({ locale, namespace: "ask" });
  let answer;
  try {
    answer = await answerQuestion(q);
  } catch {
    return <p className="rounded border border-destructive/40 bg-destructive/5 p-4">{t("failed")}</p>;
  }
  return <AskResult answer={answer} locale={locale} />;
}
