/**
 * Ask GhanaWatch: a question in plain words, answered only from GhanaWatch's own record. The language
 * side decides what is being asked (which place, which subject, which period); fixed tools read the
 * record; every figure in the answer comes from a tool, never from a language model.
 */
export const ASK_TOPICS = ["mining", "forest", "tracks", "fires", "floods", "rivers", "air", "heat", "reservoirs", "coast", "change"] as const;
export type AskTopic = (typeof ASK_TOPICS)[number];

export type PlaceKind = "country" | "region" | "district" | "reserve" | "town" | "river" | "point";

export interface AskPlace {
  kind: PlaceKind;
  name: string;
  lat: number;
  lon: number;
  /** For a district or region. */
  boundaryId?: string;
  slug?: string;
  /** The district a town, reserve or point lies in. */
  districtId?: string | null;
  districtName?: string | null;
  districtSlug?: string | null;
  /** Radius searched around a town, reserve, river or point, km. */
  radiusKm?: number;
}

export interface AskPeriod {
  from: string;
  to: string;
  /** The period as a phrase that follows a sentence: "since 2024", "in the last 90 days", "this year". */
  label: string;
  stated: boolean;
}

export interface Understood {
  place: AskPlace;
  period: AskPeriod;
  topics: AskTopic[];
  /** True when the question named no subject and every subject was looked up. */
  overview: boolean;
  /** Who read the question: the built-in rules, or the language model with the rules checking it. */
  by: "rules" | "model";
  /** Other places with the same name, when the question was ambiguous. */
  alternatives: Array<{ name: string; kind: PlaceKind; lat: number; lon: number }>;
}

export interface AskFigure {
  label: string;
  value: string;
}

export interface AskLink {
  label: string;
  href: string;
}

export interface Finding {
  topic: AskTopic;
  title: string;
  /** "found": the record has something; "none": looked and found nothing; "na": this subject does not apply here. */
  status: "found" | "none" | "na";
  /** One or two plain sentences; the answer is built from these. */
  text: string;
  figures: AskFigure[];
  items: Array<{ title: string; meta: string; href: string }>;
  links: AskLink[];
  /** Where the figures come from and how fresh they are. */
  source: string;
}

export interface AskStep {
  what: string;
  detail: string;
}

export interface AskAnswer {
  question: string;
  understood: Understood | null;
  /** The answer in plain words; empty when the question could not be placed. */
  answer: string;
  findings: Finding[];
  steps: AskStep[];
  /** What to do when the question could not be answered. */
  hint: string | null;
}
