import type { CallTurn } from "./runDebate";
import type { PresetId } from "./brief";

/**
 * A prerecorded debate. Playing it makes no network request of any kind:
 * the "transport" below just replays these strings on a timer.
 */
export const DEMO = {
  preset: "decide" as PresetId,
  task: "We're two developers building a B2B scheduling SaaS. MVP launches in 8 weeks, maybe 50 customers in year one. Should we start on SQLite or Postgres? We care most about shipping fast and not regretting it later.",
  turns: [
    {
      model: "claude-opus-5-5",
      inputTokens: 412,
      outputTokens: 498,
      text: `**Start on Postgres.**

For a multi-tenant B2B SaaS, the "fast now" advantage of SQLite is smaller than it looks, and the migration cost later is real:

1. **Concurrency.** Scheduling apps write a lot (bookings, reschedules, reminders). SQLite serializes writes; fine at 50 customers, but background jobs plus web requests contending for one writer is a classic source of "database is locked" bugs.
2. **Hosting.** Most PaaS options (Render, Fly, Railway, Heroku) give you managed Postgres with backups in one click. SQLite on ephemeral containers needs a volume plus a replication tool like Litestream, which is *more* setup, not less.
3. **Features you'll want soon:** row-level security for tenant isolation, \`tstzrange\` + exclusion constraints to prevent double-booking at the database level, and \`LISTEN/NOTIFY\` for live calendar updates.
4. **Regret asymmetry.** Moving Postgres → SQLite never happens. Moving SQLite → Postgres mid-growth means rewriting migrations, date handling and any raw SQL.

Use an ORM with good migrations (Prisma, Drizzle, SQLAlchemy) and a managed instance from day one. Local dev can still be a Docker container.`,
    },
    {
      model: "gpt-6.2-astra",
      inputTokens: 980,
      outputTokens: 402,
      text: `Mostly agree with the conclusion, but a few points are overstated:

- **Write contention is exaggerated.** With WAL mode, SQLite handles thousands of writes per second on one box. 50 customers will never get close. "Database is locked" usually means a missing \`busy_timeout\`, not a scale ceiling.
- **The real SQLite cost is operational, not performance:** single-node only, so no zero-downtime deploys across instances, and backups/restore are on you. That's the argument that matters for a two-person team.
- **Missing from the opening answer: time zones.** Scheduling is a time-zone minefield. Postgres's \`timestamptz\` and range types genuinely help; SQLite stores text/ints and every comparison becomes app logic. That's a stronger argument than concurrency.
- **The exclusion-constraint point is the killer feature** and deserves to lead. Double-booking prevention enforced by the database is hard to replicate correctly in app code.

Better framing: Postgres wins because of *correctness features for scheduling data*, not because SQLite can't scale.`,
    },
    {
      model: "claude-opus-5-5",
      inputTokens: 1520,
      outputTokens: 371,
      text: `Fair corrections. I accept that write contention isn't a real risk at this size; with WAL and a busy timeout SQLite would cope. I overstated it.

I'd push back slightly on one thing: operational simplicity *favors* Postgres here only because managed Postgres is a commodity. If they were self-hosting on one VPS, SQLite + Litestream would be the simpler choice. Worth saying explicitly so the advice holds if their hosting plan changes.

**Revised answer:** Start on managed Postgres. The deciding reasons, in order:
1. **Exclusion constraints on \`tstzrange\`** make double-booking impossible at the database level.
2. **\`timestamptz\` and range types** remove a whole class of time-zone bugs that scheduling apps are notorious for.
3. **Managed hosting** gives backups, point-in-time recovery and zero-downtime deploys with no extra work.

SQLite would be a reasonable choice only if they commit to a single self-hosted server.`,
    },
    {
      model: "gpt-6.2-astra",
      inputTokens: 1990,
      outputTokens: 214,
      text: `Settled: Postgres, for correctness features rather than scale; the revised ranking is right.

Still missing: **cost and lock-in.** Managed Postgres starts around $15–25/month; trivial, but worth stating since "shipping fast" teams often watch burn. And they should avoid provider-specific extensions early so they can switch hosts.

One remaining disagreement: I'd tell them to write the double-booking exclusion constraint *in week one*, not "soon". Retrofitting it onto dirty data later is painful because existing overlaps must be cleaned first. The opening answer treats it as a nice-to-have.`,
    },
    {
      model: "claude-opus-5-5",
      inputTokens: 2380,
      outputTokens: 446,
      text: `## Recommendation: start on managed Postgres

Both models agree. Not because SQLite can't handle your load (with WAL mode it easily could at 50 customers), but because Postgres has correctness features that matter specifically for scheduling data.

## The 3 deciding factors
1. **Double-booking prevention in the database.** A \`tstzrange\` column with an exclusion constraint makes overlapping bookings impossible, even under race conditions. Add it in week one: retrofitting it means cleaning up existing overlaps first.
2. **Time-zone correctness.** \`timestamptz\` and range types remove a class of bugs that scheduling apps are notorious for; in SQLite this all becomes app logic.
3. **Zero-ops reliability.** Managed Postgres (about $15–25/month) gives backups, point-in-time recovery and multi-instance deploys without extra work from a two-person team.

## What would change the recommendation
If you commit to a **single self-hosted server**, SQLite + Litestream becomes the simpler option, and its performance is not the bottleneck.

## Practical next steps
Use an ORM with solid migrations, run Postgres in Docker locally, and avoid host-specific extensions so you can switch providers later.

## Open disagreements
None of substance. The models differed only on how urgent the exclusion constraint is; the synthesis sides with "week one".`,
    },
  ],
};

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const t = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });

/** A CallTurn that replays the recording. It never touches fetch, the key, or the network. */
export function demoCallTurn(speed = 1): CallTurn {
  let i = 0;
  return async (_req, _key, signal, onEvent) => {
    const rec = DEMO.turns[i++];
    if (!rec) throw new Error("Demo has no more turns");
    await sleep(350 / speed, signal);
    onEvent({ type: "start", model: rec.model });
    const words = rec.text.match(/\S+\s*/g) ?? [];
    for (let w = 0; w < words.length; w += 3) {
      await sleep(28 / speed, signal);
      onEvent({ type: "delta", text: words.slice(w, w + 3).join("") });
    }
    onEvent({ type: "usage", inputTokens: rec.inputTokens, outputTokens: rec.outputTokens });
    onEvent({ type: "done", stopReason: "end_turn" });
  };
}
