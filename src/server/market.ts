import { connect, type ConnectionsEnv } from "@clawnify/connections";
import { get, query, run } from "@clawnify/db";
import { z } from "zod";
import type { Bar } from "../lab/spec";

export type MarketEnv = ConnectionsEnv & {
  DB: D1Database;
  LOCAL_DEMO?: string;
};
export type Interval = "15min" | "1h" | "1day" | "1week";

export class MarketError extends Error {
  constructor(
    readonly status: 422 | 429 | 502,
    message: string,
  ) {
    super(message);
  }
}
const rateLimited = () =>
  new MarketError(429, "Twelve Data rate limit reached. Retry in a minute.");
const unavailable = () =>
  new MarketError(
    422,
    "No candles available. Check the symbol and your Twelve Data market access.",
  );

export const seconds: Record<Interval, number> = {
  "15min": 900,
  "1h": 3600,
  "1day": 86400,
  "1week": 604800,
};

const price = z
  .string()
  .trim()
  .min(1)
  .transform(Number)
  .pipe(z.number().finite());
const response = z.object({
  meta: z.object({
    symbol: z.string(),
    exchange: z.string().optional(),
    currency: z.string().optional(),
  }),
  values: z.array(
    z.object({
      datetime: z.string(),
      open: price,
      high: price,
      low: price,
      close: price,
    }),
  ),
});
export type Meta = { symbol: string; exchange?: string; currency?: string };

// One Twelve Data time_series request, through the workspace connection (or
// the public demo key on a local demo). Answers bars oldest first; an empty
// list means the provider has no data for that range.
export async function timeSeries(
  env: MarketEnv,
  params: Record<string, string>,
): Promise<{ meta: Meta | null; bars: Bar[] }> {
  const search = new URLSearchParams({ ...params, timezone: "UTC" });
  let payload: unknown;
  try {
    if (env.LOCAL_DEMO === "true" && !env.CREDENTIALS && !env.CLAWNIFY_TOKEN) {
      search.set("apikey", "demo");
      const res = await fetch("https://api.twelvedata.com/time_series?" + search);
      payload = await res.json();
    } else {
      payload = await connect("twelve_data", env).rawRequest({
        method: "GET",
        endpoint: "/time_series?" + search,
      });
    }
  } catch (e) {
    // The broker throws on a provider status of 400 and up, quoting it as
    // "twelve_data 404: {…}".
    const text = e instanceof Error ? e.message : "";
    if (/\b429\b/.test(text)) throw rateLimited();
    if (/\b404\b/.test(text)) return { meta: null, bars: [] };
    if (/\b4\d\d\b/.test(text)) throw unavailable();
    throw new MarketError(
      502,
      "Market data is unavailable. Check your Twelve Data connection and retry.",
    );
  }
  const parsed = response.safeParse(payload);
  if (!parsed.success) {
    const code = z.object({ code: z.coerce.number() }).safeParse(payload);
    if (code.success && code.data.code === 429) throw rateLimited();
    if (code.success && code.data.code === 404) return { meta: null, bars: [] };
    throw unavailable();
  }
  const bars = parsed.data.values
    .map(({ datetime, ...ohlc }) => ({
      ...ohlc,
      time:
        Date.parse(
          datetime.length === 10
            ? datetime + "T00:00:00Z"
            : datetime.replace(" ", "T") + "Z",
        ) / 1000,
    }))
    .sort((a, b) => a.time - b.time);
  if (
    bars.some(
      (b, i) =>
        !Number.isFinite(b.time) || (i > 0 && bars[i - 1].time === b.time),
    )
  )
    throw new MarketError(502, "Twelve Data returned invalid candle times.");
  return { meta: parsed.data.meta, bars };
}

// Closed candles are cached in the app's database, so testing a second
// strategy on the same market spends no market-data requests. Each row holds
// one time bucket of at most 5000 candles, well under the 2 MB row limit.
const PAGE = 5000;
const MAX_PAGES = 6;
const bucketOf = (interval: Interval, time: number) =>
  Math.floor(time / (PAGE * seconds[interval]));
const stamp = (time: number) =>
  new Date(time * 1000).toISOString().slice(0, 19).replace("T", " ");

type Series = {
  first_time: number;
  last_time: number;
  complete_from: number | null;
  checked_at: number;
};
type Packed = [number, number, number, number, number];

async function save(symbol: string, interval: Interval, bars: Bar[]) {
  const groups = new Map<number, Bar[]>();
  for (const b of bars) {
    const k = bucketOf(interval, b.time);
    groups.set(k, [...(groups.get(k) ?? []), b]);
  }
  for (const [bucket, fresh] of groups) {
    const row = await get<{ bars: string }>(
      "SELECT bars FROM candle_buckets WHERE symbol=? AND interval=? AND bucket=?",
      [symbol, interval, bucket],
    );
    const merged = new Map<number, Packed>();
    for (const p of row ? (JSON.parse(row.bars) as Packed[]) : [])
      merged.set(p[0], p);
    for (const b of fresh)
      merged.set(b.time, [b.time, b.open, b.high, b.low, b.close]);
    const packed = [...merged.values()].sort((a, b) => a[0] - b[0]);
    await run(
      "INSERT INTO candle_buckets(symbol,interval,bucket,bars) VALUES(?,?,?,?) ON CONFLICT(symbol,interval,bucket) DO UPDATE SET bars=excluded.bars",
      [symbol, interval, bucket, JSON.stringify(packed)],
    );
  }
}

// Page backwards from `end` (or now) until candles reach `until` or the
// provider runs out. Hands each page to `onPage` once it is saved, so a load
// cut short by the page budget or a rate limit continues where it stopped.
async function fetchBack(
  env: MarketEnv,
  symbol: string,
  interval: Interval,
  o: {
    until: number;
    now: number;
    budget: { pages: number };
    end?: number;
    size?: number;
    onPage: (closed: Bar[]) => Promise<void>;
  },
) {
  let oldest = o.end ?? Infinity,
    size = o.size ?? PAGE;
  while (oldest > o.until) {
    if (o.budget.pages-- <= 0)
      throw new MarketError(
        429,
        "Still loading market history. Retry in a minute to continue.",
      );
    const params: Record<string, string> = {
      symbol,
      interval,
      outputsize: String(size),
    };
    if (oldest !== Infinity) params.end_date = stamp(oldest);
    const { bars } = await timeSeries(env, params);
    // A candle still forming changes until it closes; keep only closed ones.
    const closed = bars.filter(
      (b) => b.time < oldest && b.time + seconds[interval] <= o.now,
    );
    if (closed.length) {
      await save(symbol, interval, closed);
      await o.onPage(closed);
      oldest = closed[0].time;
    }
    if (!closed.length || bars.length < size) return { exhausted: true };
    size = PAGE;
  }
  return { exhausted: false };
}

// Closed candles from `from` to now, fetching only what the cache lacks. The
// cache always holds one unbroken run of candles, first_time to last_time.
export async function history(
  env: MarketEnv,
  symbol: string,
  interval: Interval,
  from: number,
): Promise<Bar[]> {
  const now = Math.floor(Date.now() / 1000),
    step = seconds[interval],
    budget = { pages: MAX_PAGES };
  const row = await get<Series>(
    "SELECT first_time,last_time,complete_from,checked_at FROM candle_series WHERE symbol=? AND interval=?",
    [symbol, interval],
  );
  const s: Series = row ?? {
    first_time: Number.MAX_SAFE_INTEGER,
    last_time: 0,
    complete_from: null,
    checked_at: now,
  };
  const persist = () =>
    run(
      "INSERT INTO candle_series(symbol,interval,first_time,last_time,complete_from,checked_at) VALUES(?,?,?,?,?,?) ON CONFLICT(symbol,interval) DO UPDATE SET first_time=excluded.first_time,last_time=excluded.last_time,complete_from=excluded.complete_from,checked_at=excluded.checked_at",
      [symbol, interval, s.first_time, s.last_time, s.complete_from, s.checked_at],
    );
  if (row && now - s.checked_at >= Math.min(step, 3600)) {
    // Candles closed since the last load, in one page sized to the gap. The
    // end of the run moves only once the gap is filled, so a refresh cut
    // short never leaves a hole.
    if (s.last_time + 2 * step <= now) {
      let newest = s.last_time;
      await fetchBack(env, symbol, interval, {
        until: s.last_time,
        now,
        budget,
        size: Math.min(PAGE, Math.ceil((now - s.last_time) / step) + 2),
        onPage: async (closed) => {
          newest = Math.max(newest, closed.at(-1)!.time);
        },
      });
      s.last_time = newest;
    }
    s.checked_at = now;
    await persist();
  }
  if (!row || (from < s.first_time && s.complete_from === null)) {
    const r = await fetchBack(env, symbol, interval, {
      until: from,
      now,
      budget,
      end: row ? s.first_time : undefined,
      onPage: async (closed) => {
        s.first_time = Math.min(s.first_time, closed[0].time);
        s.last_time = Math.max(s.last_time, closed.at(-1)!.time);
        await persist();
      },
    });
    if (!s.last_time) throw unavailable();
    if (r.exhausted) {
      s.complete_from = s.first_time;
      await persist();
    }
  }
  return cached(symbol, interval, from, now);
}

// Cached candles in [from, to], oldest first. Reads the database only.
export async function cached(
  symbol: string,
  interval: Interval,
  from: number,
  to: number,
): Promise<Bar[]> {
  const rows = await query<{ bars: string }>(
    "SELECT bars FROM candle_buckets WHERE symbol=? AND interval=? AND bucket BETWEEN ? AND ? ORDER BY bucket",
    [symbol, interval, bucketOf(interval, from), bucketOf(interval, to)],
  );
  const out: Bar[] = [];
  for (const row of rows)
    for (const [time, open, high, low, close] of JSON.parse(
      row.bars,
    ) as Packed[])
      if (time >= from && time <= to) out.push({ time, open, high, low, close });
  return out;
}
