# Ask GhanaWatch

A visitor types a question about a place in Ghana ("What is happening in Obuasi?", "Any galamsey in Atewa
forest since 2024?") and gets an answer drawn only from GhanaWatch's own record, with the figures, the records
behind them and the steps taken. Page: `/ask`; API: `GET /api/v1/ask?q=`.

## Design rule

No figure in an answer is written by a language model. The work is split in four steps
(`src/lib/server/ask/index.ts`):

1. **Read** the question for its place, subjects and period.
   - Place: the longest name in the question that the gazetteer knows (regions, districts, protected areas,
     towns, rivers from the database; `gazetteer.ts`), with the usual short forms ("Obuasi" for Obuasi
     Municipal, "Atewa forest" for Atewa Range Forest Reserve), one or two letters of spelling slip in district
     and region names, and coordinates. A name with several meanings goes to the district first and the others
     are offered. With no place, the answer covers the whole country and says so.
   - Subjects: mining, forest, tracks, fires, floods, rivers, air, heat, reservoirs, coast, change
     (`understand.ts`). With none named, all are looked up and only those with something to say are shown.
   - Period: "since 2024", "in the last 6 months", "between 2020 and 2022", "this year"; the last 90 days
     otherwise. Kept inside the record (2018 to today).
2. **Look up** each subject with a fixed tool (`tools.ts`) that reads the database, or the Time machine for
   "change". A tool returns found, nothing on record, or does not apply here; it never guesses.
3. **Check**: dates and place are validated before any tool runs; a subject that does not apply is said so.
4. **Answer** with the tools' own sentences, what was found first.

## The optional language model

`deploy/console-ask.sh [model]` starts a small open model under Ollama on the server (default `phi4-mini`, MIT
licence, about 2.5 GB) and sets `ASK_LLM_URL` and `ASK_LLM_MODEL`. The model does one thing: it turns the
question into `{place, topics, from, to}` (`model.ts`). This helps with loose phrasing and with questions in Twi,
Ga, Ewe or pidgin. It does not see the data and does not write the answer. Its reading is checked: the place must
be in the gazetteer, the subjects must be on the fixed list, the dates must parse and lie inside the record. If it
is slow (20 s), absent or wrong, the rules read the question alone. The question is passed to it as quoted data,
and nothing it returns can reach a tool except through those checks.

On a server without a GPU a model of this size answers in a few seconds because it writes only a short JSON
object. Any OpenAI-compatible endpoint can be used instead by setting the two variables by hand
(`ASK_LLM_KEY` for a bearer token).

## Limits

- "Nothing on record" means the detectors found nothing in that place and period, not that nothing happened; a
  place the scans have not yet reached reads the same. The source line under each finding names the detector.
- Towns, reserves and rivers come from OpenStreetMap names in the database; a place missing there is not known.
- The model path is covered by tests with a stand-in endpoint; it has not yet been run against a live model.
