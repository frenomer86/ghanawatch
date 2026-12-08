"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Download, MapPinned, Search } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { groundViewHref } from "@/lib/explore/imagery";
import { describeChange, timelineChange, type Timeline } from "@/lib/explore/timeline";
import { FilmBar, type FilmBarFrame } from "@/components/explore/film-bar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { CoverChart } from "./cover-chart";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Time machine for one spot: its dry-season pictures year by year, and the measured ground cover. */
export function TimeMachine({ lat, lon }: { lat: number; lon: number }) {
  const t = useTranslations("timeline");
  const [data, setData] = useState<Timeline | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const ac = new AbortController();
    fetch(`/api/v1/explore/timeline?lat=${lat}&lon=${lon}`, { signal: ac.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(r.status === 429 || r.status === 503 ? t("busy") : t("failed"));
        return (await r.json()) as Timeline;
      })
      .then((d) => {
        setData(d);
        const withFrames = d.years.filter((y) => y.frame);
        setIdx(Math.max(0, withFrames.length - 1));
      })
      .catch((e: unknown) => {
        if ((e as Error).name !== "AbortError") setError(e instanceof Error ? e.message : t("failed"));
      });
  }, [lat, lon, t]);

  const frames = useMemo(() => (data?.years ?? []).filter((y) => y.frame), [data]);
  const bar: FilmBarFrame[] = frames.map((y) => ({ key: String(y.year), label: `${y.year}, ${day(y.frame!.date)}`, short: String(y.year), kind: "mosaic" }));
  const current = frames[Math.min(idx, frames.length - 1)] ?? null;

  useEffect(() => {
    if (!playing || frames.length < 2) return;
    const id = setInterval(() => setIdx((i) => (i + 1) % frames.length), 1100);
    return () => clearInterval(id);
  }, [playing, frames.length]);

  if (error) return <p className="rounded border border-destructive/40 bg-destructive/5 p-4">{error}</p>;
  if (!data) {
    return (
      <div aria-busy="true">
        <p className="mb-3 text-muted-foreground">{t("loading")}</p>
        <div className="grid gap-6 lg:grid-cols-2">
          <Skeleton className="aspect-square w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    );
  }
  if (!data.years.length) return <p>{t("none")}</p>;

  const change = timelineChange(data.years);
  return (
    <div>
      <p className="max-w-3xl font-heading text-xl leading-snug sm:text-2xl">{describeChange(change, data.areaHa)}</p>
      <div className="mt-6 grid gap-8 lg:grid-cols-2">
        <section aria-label={t("pictures")}>
          {current?.frame ? (
            <figure>
              <div className="relative overflow-hidden rounded border bg-muted">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={current.frame.url} alt={t("frameAlt", { year: current.year, date: day(current.frame.date) })} width={400} height={400} className="block aspect-square w-full" />
                <svg viewBox="0 0 100 100" className="pointer-events-none absolute inset-0 size-full" aria-hidden>
                  <circle cx="50" cy="50" r="25" fill="none" stroke="#fff" strokeOpacity="0.85" strokeWidth="0.4" strokeDasharray="1.2 1.2" />
                </svg>
                <span className="absolute left-2 top-2 rounded bg-forest-900/90 px-2 py-0.5 text-lg font-semibold text-white tabular-nums">{current.year}</span>
              </div>
              <figcaption className="mt-2 text-sm text-muted-foreground">{t("frameCaption", { date: day(current.frame.date) })}</figcaption>
            </figure>
          ) : (
            <p>{t("noPictures")}</p>
          )}
          {frames.length > 1 && (
            <FilmBar
              className="mt-3"
              frames={bar}
              index={Math.min(idx, frames.length - 1)}
              playing={playing}
              onIndex={setIdx}
              onPlaying={setPlaying}
              labels={{ play: t("play"), pause: t("pause"), previous: t("previous"), next: t("next"), timeline: t("scrub") }}
            />
          )}
        </section>
        <section aria-label={t("measured")}>
          <h2 className="font-heading text-lg font-semibold">{t("measured")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("measuredNote", { ha: data.areaHa })}</p>
          <div className="mt-3">
            <CoverChart
              years={data.years}
              selected={current?.year ?? null}
              onSelect={(yr) => {
                const i = frames.findIndex((f) => f.year === yr);
                if (i >= 0) {
                  setPlaying(false);
                  setIdx(i);
                }
              }}
              labels={{ chart: t("chart"), dense: t("dense"), other: t("other"), bare: t("bare"), water: t("water"), unreliable: t("unreliable"), year: t("year") }}
            />
          </div>
          {current && (
            <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 border-t pt-4 text-sm sm:grid-cols-4">
              {(
                [
                  ["dense", current.densePct],
                  ["other", current.otherPct],
                  ["bare", current.barePct],
                  ["water", current.waterPct],
                ] as const
              ).map(([k, v]) => (
                <div key={k}>
                  <dt className="text-muted-foreground">{t(k)}</dt>
                  <dd className="text-xl font-semibold tabular-nums">{v}%</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      </div>
      <div className="mt-8 flex flex-wrap gap-2">
        {frames.length > 1 && (
          <Button asChild>
            <a href={`/api/v1/explore/timelapse?lat=${lat}&lon=${lon}`} download={`ghanawatch-${lat}_${lon}.gif`}>
              <Download className="size-4" aria-hidden />
              {t("download")}
            </a>
          </Button>
        )}
        <Button asChild variant="outline">
          <a href={groundViewHref(lat, lon)}>
            <MapPinned className="size-4" aria-hidden />
            {t("groundView")}
          </a>
        </Button>
        <Button asChild variant="outline">
          <Link href={`/check?lat=${lat}&lon=${lon}`}>
            <Search className="size-4" aria-hidden />
            {t("checkLand")}
          </Link>
        </Button>
      </div>
      <p className="mt-6 max-w-3xl text-sm text-muted-foreground">{t("method")}</p>
    </div>
  );
}
