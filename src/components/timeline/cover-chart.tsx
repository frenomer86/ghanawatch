import type { TimelineYear } from "@/lib/explore/timeline";

export const COVER_COLORS = { dense: "#1f6f4a", other: "#a9cfa0", bare: "#c9952f", water: "#2f6f9f" } as const;

/**
 * Ground cover by year as stacked bars: each bar is the ground within the circle in one dry season. A
 * cloudy or hazy season is drawn hatched and pale so it is not read as a change. The selected year is
 * outlined; clicking a bar selects it. The figures are repeated in a table for screen readers.
 */
export function CoverChart({
  years,
  selected,
  onSelect,
  labels,
}: {
  years: TimelineYear[];
  selected: number | null;
  onSelect?: (year: number) => void;
  labels: { chart: string; dense: string; other: string; bare: string; water: string; unreliable: string; year: string };
}) {
  const W = 640;
  const H = 220;
  const padL = 34;
  const padB = 24;
  const padT = 8;
  const bw = (W - padL) / Math.max(1, years.length);
  const y = (pct: number) => padT + ((H - padT - padB) * (100 - pct)) / 100;
  const parts = [
    ["dense", "densePct"],
    ["other", "otherPct"],
    ["bare", "barePct"],
    ["water", "waterPct"],
  ] as const;
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={labels.chart}>
        <defs>
          <pattern id="gw-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="#ffffff" fillOpacity="0.55" />
            <line x1="0" y1="0" x2="0" y2="6" stroke="#ffffff" strokeWidth="3" />
          </pattern>
        </defs>
        {[0, 50, 100].map((p) => (
          <g key={p}>
            <line x1={padL} x2={W} y1={y(p)} y2={y(p)} className="stroke-border" strokeWidth={1} />
            <text x={padL - 6} y={y(p) + 4} textAnchor="end" className="fill-muted-foreground text-[11px]">
              {p}%
            </text>
          </g>
        ))}
        {years.map((yr, i) => {
          const x = padL + i * bw + bw * 0.14;
          const w = bw * 0.72;
          const usable = yr.status === "ok";
          let acc = 0;
          return (
            <g key={yr.year} onClick={onSelect ? () => onSelect(yr.year) : undefined} className={onSelect ? "cursor-pointer" : undefined}>
              <title>
                {`${yr.year}: ${labels.dense} ${yr.densePct}%, ${labels.other} ${yr.otherPct}%, ${labels.bare} ${yr.barePct}%, ${labels.water} ${yr.waterPct}%${usable ? "" : ` (${labels.unreliable})`}`}
              </title>
              {yr.status !== "no-imagery" &&
                parts.map(([k, f]) => {
                  const v = yr[f];
                  const top = y(acc + v);
                  const h = y(acc) - top;
                  acc += v;
                  return h > 0 ? <rect key={k} x={x} y={top} width={w} height={h} fill={COVER_COLORS[k]} /> : null;
                })}
              {!usable && <rect x={x} y={y(100)} width={w} height={y(0) - y(100)} fill="url(#gw-hatch)" />}
              {yr.year === selected && <rect x={x - 2} y={y(100) - 2} width={w + 4} height={y(0) - y(100) + 4} fill="none" className="stroke-foreground" strokeWidth={2} />}
              <text x={x + w / 2} y={H - 7} textAnchor="middle" className={yr.year === selected ? "fill-foreground text-[11px] font-semibold" : "fill-muted-foreground text-[11px]"}>
                {yr.year}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-2 text-sm text-muted-foreground">
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {parts.map(([k]) => (
            <li key={k} className="flex items-center gap-1.5">
              <span aria-hidden className="inline-block size-3" style={{ background: COVER_COLORS[k] }} />
              {labels[k]}
            </li>
          ))}
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="inline-block size-3 border border-border bg-[repeating-linear-gradient(45deg,#fff_0_2px,#bbb_2px_4px)]" />
            {labels.unreliable}
          </li>
        </ul>
      </figcaption>
      <table className="sr-only">
        <caption>{labels.chart}</caption>
        <thead>
          <tr>
            <th scope="col">{labels.year}</th>
            <th scope="col">{labels.dense}</th>
            <th scope="col">{labels.other}</th>
            <th scope="col">{labels.bare}</th>
            <th scope="col">{labels.water}</th>
          </tr>
        </thead>
        <tbody>
          {years.map((yr) => (
            <tr key={yr.year}>
              <th scope="row">
                {yr.year}
                {yr.status === "ok" ? "" : ` (${labels.unreliable})`}
              </th>
              <td>{yr.densePct}%</td>
              <td>{yr.otherPct}%</td>
              <td>{yr.barePct}%</td>
              <td>{yr.waterPct}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
