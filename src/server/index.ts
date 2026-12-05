import { createApp, user } from "@clawnify/app";
import { get, query, run } from "@clawnify/db";
import { connect, type ConnectionsEnv } from "@clawnify/connections";
import { z } from "zod";
import { chartKey, drawing, type Saved } from "../shared";

type Env = {
  Bindings: ConnectionsEnv & { DB: D1Database; LOCAL_DEMO?: string };
  Variables: { owner: string };
};
const app = createApp<Env>({ title: "OpenCharts", version: "0.1.0" });
app.use("/api/*", async (c, next) => {
  const local =
    c.env.LOCAL_DEMO === "true" &&
    ["localhost", "127.0.0.1"].includes(new URL(c.req.url).hostname);
  const owner = user(c)?.id ?? (local ? "local-demo" : null);
  if (!owner) return c.json({ error: "Sign in to open your charts." }, 401);
  c.set("owner", owner);
  c.header("Cache-Control", "private, no-store");
  await next();
});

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
  values: z
    .array(
      z.object({
        datetime: z.string(),
        open: price,
        high: price,
        low: price,
        close: price,
      }),
    )
    .min(1),
});
app.get("/api/candles", async (c) => {
  const key = chartKey.safeParse(c.req.query());
  if (!key.success)
    return c.json({ error: "Enter a valid symbol and interval." }, 400);
  const { symbol, interval } = key.data;
  const params = new URLSearchParams({
    symbol,
    interval,
    timezone: "UTC",
    outputsize: "250",
  });
  let payload: unknown;
  try {
    if (
      c.env.LOCAL_DEMO === "true" &&
      !c.env.CREDENTIALS &&
      !c.env.CLAWNIFY_TOKEN
    ) {
      params.set("apikey", "demo");
      const res = await fetch(
        "https://api.twelvedata.com/time_series?" + params,
      );
      payload = await res.json();
    } else {
      payload = await connect("twelve_data", c.env).rawRequest({
        method: "GET",
        endpoint: "/time_series?" + params,
      });
    }
  } catch {
    return c.json(
      {
        error:
          "Market data is unavailable. Check your Twelve Data connection and retry.",
      },
      502,
    );
  }
  const parsed = response.safeParse(payload);
  if (!parsed.success) {
    const code = z.object({ code: z.coerce.number() }).safeParse(payload);
    if (code.success && code.data.code === 429)
      return c.json(
        { error: "Twelve Data rate limit reached. Retry in a minute." },
        429,
      );
    return c.json(
      {
        error:
          "No candles available. Check the symbol and your Twelve Data market access.",
      },
      422,
    );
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
  ) {
    return c.json({ error: "Twelve Data returned invalid candle times." }, 502);
  }
  return c.json({ ...parsed.data.meta, interval, bars });
});

type Row = {
  id: string;
  kind: "level" | "trend";
  time1: number;
  price1: number;
  time2: number;
  price2: number;
};
app.get("/api/drawings", async (c) => {
  const key = chartKey.safeParse(c.req.query());
  if (!key.success) return c.json({ error: "Invalid chart." }, 400);
  const rows = await query<Row>(
    "SELECT id,kind,time1,price1,time2,price2 FROM drawings WHERE owner=? AND symbol=? AND interval=? ORDER BY rowid",
    [c.get("owner"), key.data.symbol, key.data.interval],
  );
  return c.json(
    rows.map((r): Saved => {
      const a = { time: r.time1, price: r.price1 };
      return r.kind === "level"
        ? { id: r.id, kind: r.kind, a }
        : { id: r.id, kind: r.kind, a, b: { time: r.time2, price: r.price2 } };
    }),
  );
});
app.post("/api/drawings", async (c) => {
  const parsed = chartKey
    .extend({ drawing })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Invalid drawing." }, 400);
  const { symbol, interval, drawing: d } = parsed.data;
  if (d.kind === "trend" && d.a.time === d.b.time)
    return c.json({ error: "Choose two different candles." }, 400);
  const id = crypto.randomUUID();
  await run(
    "INSERT INTO drawings(id,owner,symbol,interval,kind,time1,price1,time2,price2) VALUES(?,?,?,?,?,?,?,?,?)",
    [
      id,
      c.get("owner"),
      symbol,
      interval,
      d.kind,
      d.a.time,
      d.a.price,
      d.kind === "trend" ? d.b.time : null,
      d.kind === "trend" ? d.b.price : null,
    ],
  );
  return c.json({ ...d, id }, 201);
});
app.delete("/api/drawings/:id", async (c) => {
  const args = [c.req.param("id"), c.get("owner")];
  const row = await get("SELECT id FROM drawings WHERE id=? AND owner=?", args);
  if (!row) return c.json({ error: "Drawing not found." }, 404);
  await run("DELETE FROM drawings WHERE id=? AND owner=?", args);
  return c.json({ ok: true });
});
export default app;
