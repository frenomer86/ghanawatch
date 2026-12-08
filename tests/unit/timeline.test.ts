import { describe, expect, it } from "vitest";
import { describeChange, timelineChange, type TimelineYear } from "@/lib/explore/timeline";
import { caption } from "@/lib/server/explore/timelapse";
import { coverShares, flagSpikes } from "@/lib/server/explore/timeline";

/** Time machine: yearly ground cover of a place and the sentence that sums it up. */
const yr = (year: number, densePct: number, barePct = 0, waterPct = 0, status: TimelineYear["status"] = "ok"): TimelineYear => ({
  year,
  from: `${year}-01-01`,
  to: `${year}-03-31`,
  status,
  densePct,
  barePct,
  waterPct,
  otherPct: 100 - densePct - barePct - waterPct,
  clearShare: 1,
  scenes: 6,
  frame: null,
});

describe("ground cover of one season", () => {
  it("classes each clearly seen pixel inside the circle once, water first", () => {
    const ndvi = Float32Array.from([0.8, 0.7, 0.45, 0.1, 0.2, 0.9, 0.9]);
    const ndwi = Float32Array.from([-0.5, -0.4, -0.3, -0.2, 0.3, -0.5, -0.5]);
    const count = Uint8Array.from([3, 2, 1, 4, 2, 0, 2]);
    const inside = Uint8Array.from([1, 1, 1, 1, 1, 1, 0]);
    // Five of the six pixels in the circle were seen: two dense, one other, one bare, one water.
    expect(coverShares({ ndvi, ndwi, count }, inside)).toEqual({ densePct: 40, barePct: 20, waterPct: 20, otherPct: 20, clearShare: 0.83 });
  });

  it("reports nothing rather than zeros when the circle was never seen", () => {
    const z = { ndvi: new Float32Array(2), ndwi: new Float32Array(2), count: new Uint8Array(2) };
    expect(coverShares(z, Uint8Array.from([1, 1]))).toMatchObject({ clearShare: 0, otherPct: 0 });
  });
});

describe("a hazy season", () => {
  it("is marked when it stands far from both neighbours, which agree with each other", () => {
    const out = flagSpikes([yr(2018, 25), yr(2019, 87), yr(2020, 89), yr(2021, 40), yr(2022, 86), yr(2023, 84)]);
    expect(out.map((y) => y.status)).toEqual(["unreliable", "ok", "ok", "unreliable", "ok", "ok"]);
  });

  it("is not confused with a real clearing: a drop that stays, or the newest year", () => {
    const stays = flagSpikes([yr(2019, 90), yr(2020, 88), yr(2021, 50), yr(2022, 48), yr(2023, 45)]);
    expect(stays.every((y) => y.status === "ok")).toBe(true);
    const newest = flagSpikes([yr(2022, 90), yr(2023, 88), yr(2024, 40)]);
    expect(newest.at(-1)?.status).toBe("ok");
  });
});

describe("what changed", () => {
  it("compares the first and last usable seasons and names the sharpest loss", () => {
    const years = [yr(2018, 25, 0, 0, "unreliable"), yr(2019, 92, 0.4), yr(2020, 90, 1), yr(2021, 78, 6), yr(2022, 77, 9.9, 0.2, "cloudy"), yr(2023, 70, 14, 1.2)];
    const c = timelineChange(years)!;
    expect(c.first.year).toBe(2019);
    expect(c.last.year).toBe(2023);
    expect(c.dense).toBe(-22);
    expect(c.sharpest).toEqual({ from: 2020, to: 2021, drop: 12 });
    expect(describeChange(c, 314)).toBe(
      "Between the 2019 and 2023 dry seasons, dense vegetation fell from 92% to 70% of the ground (about 69 ha); bare, dry or built-up ground grew from 0% to 14%; open water grew from 0.0% to 1.2%. The sharpest loss of vegetation came between 2020 and 2021.",
    );
  });

  it("says so when nothing moved, or when there is too little to compare", () => {
    expect(describeChange(timelineChange([yr(2019, 80, 5), yr(2024, 81, 5)]), 314)).toBe("Between the 2019 and 2024 dry seasons the ground cover here stayed much the same.");
    expect(describeChange(timelineChange([yr(2024, 81)]), 314)).toMatch(/not yet two clear dry seasons/);
  });
});

describe("the film's caption", () => {
  it("stamps the year and date and escapes the place", () => {
    const svg = caption(2026, "2026-01-25", "A<b>&");
    expect(svg).toContain(">2026<");
    expect(svg).toContain("25 Jan 2026 · A&lt;b&gt;&amp;");
  });
});
