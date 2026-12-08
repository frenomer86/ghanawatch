import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { resolveLocale } from "@/i18n/locale";
import { Link } from "@/i18n/navigation";
import { explorePointQuery } from "@/lib/domain/validation";
import type { Locale } from "@/lib/domain/types";
import { AppShell } from "@/components/layout/app-shell";
import { TimeMachine } from "@/components/timeline/time-machine";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export async function generateMetadata({ params }: PageProps<"/[locale]/timeline">): Promise<Metadata> {
  const locale = resolveLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "timeline" });
  return { title: t("title"), description: t("intro") };
}

/** Time machine: one place, every dry season since 2018, in pictures and in measured ground cover. */
export default async function TimelinePage({ params, searchParams }: PageProps<"/[locale]/timeline">) {
  const locale = resolveLocale((await params).locale);
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "timeline" });
  return (
    <AppShell>
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <p className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{t("kicker")}</p>
        <h1 className="mt-1 font-heading text-3xl font-semibold">{t("title")}</h1>
        <p className="mt-2 max-w-3xl text-muted-foreground">{t("intro")}</p>
        <div className="mt-8">
          <Suspense fallback={<Skeleton className="h-96 w-full" />}>
            <WithPoint searchParams={searchParams} locale={locale} />
          </Suspense>
        </div>
      </div>
    </AppShell>
  );
}

async function WithPoint({ searchParams, locale }: { searchParams: PageProps<"/[locale]/timeline">["searchParams"]; locale: Locale }) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const point = explorePointQuery.safeParse({ lat: one(sp.lat), lon: one(sp.lon) });
  const t = await getTranslations({ locale, namespace: "timeline" });
  if (!point.success) {
    return (
      <div className="max-w-xl">
        <p>{t("pickPlace")}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/ask">{t("askInstead")}</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/map">{t("openMap")}</Link>
          </Button>
        </div>
      </div>
    );
  }
  const lat = Number(point.data.lat.toFixed(3));
  const lon = Number(point.data.lon.toFixed(3));
  return <TimeMachine lat={lat} lon={lon} />;
}
