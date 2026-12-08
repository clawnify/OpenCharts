import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Chart } from "./Chart";
import {
  chartKey,
  defaultSymbol,
  intervals,
  type Anchor,
  type Drawing,
  type Market,
  type Saved,
} from "../shared";
import {
  AppNav,
  reportLocation,
  useHostNavigate,
  useHostChanges,
  useChatContext,
} from "@clawnify/app/client";
import { ChartCandlestick } from "lucide-react";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import {
  BacktestPage,
  BacktestsPage,
  ForwardTestPage,
  ForwardTestsPage,
  intervalLabels,
  LabSummary,
} from "./Lab";
import { fmt, request } from "./lib/request";
import "./style.css";

async function loadDrawings(q: string, signal: AbortSignal) {
  const rows: Saved[] = [];
  for (let page = 1; ; page++) {
    const result = await request<{ items: Saved[]; total: number }>(
      `/api/drawings${q}&page=${page}&limit=100`,
      { signal },
    );
    rows.push(...result.items);
    if (!result.items.length || page * 100 >= result.total) return rows;
  }
}
function setModeFromURL() {
  const q = new URLSearchParams(location.search);
  document.documentElement.toggleAttribute(
    "data-agent",
    q.has("agent") || q.get("mode") === "agent",
  );
}
setModeFromURL();

type Key = ReturnType<typeof chartKey.parse>;
function keyFromURL(): Key {
  const parsed = chartKey.safeParse(
    Object.fromEntries(new URLSearchParams(location.search)),
  );
  return parsed.success
    ? parsed.data
    : { symbol: defaultSymbol, interval: "1day" };
}

// Screens by path. Every screen is addressable, so a reload, a shared link or
// the dashboard chat lands on the same one.
type Route =
  | { page: "chart" }
  | { page: "lab" }
  | { page: "backtest"; id: string }
  | { page: "forward" }
  | { page: "forwardTest"; id: string };
function routeOf(pathname: string): Route | null {
  if (pathname === "/") return { page: "chart" };
  if (pathname === "/lab") return { page: "lab" };
  if (pathname === "/forward") return { page: "forward" };
  const m = /^\/(lab|forward)\/([0-9a-f-]{36})$/.exec(pathname);
  if (!m) return null;
  return m[1] === "lab"
    ? { page: "backtest", id: m[2] }
    : { page: "forwardTest", id: m[2] };
}

function App() {
  const [path, setPath] = useState(() => location.pathname + location.search);
  useEffect(() => {
    const back = () => setPath(location.pathname + location.search);
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  function navigate(to: string) {
    const url = new URL(to, location.origin);
    if (url.origin !== location.origin || !routeOf(url.pathname)) return;
    history.pushState(null, "", url.pathname + url.search);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }
  useHostNavigate(navigate);
  useEffect(() => {
    setModeFromURL();
    reportLocation(path);
  }, [path]);
  const url = new URL(path, location.origin);
  const route = routeOf(url.pathname) ?? { page: "chart" };
  const active =
    route.page === "backtest" ? "lab" : route.page === "forwardTest" ? "forward" : route.page;
  return (
    <div className="shell">
      <AppNav
        title="OpenCharts"
        icon="bar-chart-3"
        groups={[
          {
            items: [
              { id: "chart", label: "Market charts", home: true, href: "/" },
              { id: "lab", label: "Backtests", href: "/lab", icon: "history", color: "blue" },
              { id: "forward", label: "Forward tests", href: "/forward", icon: "activity", color: "green" },
            ],
          },
        ]}
        active={active}
        onNavigate={(item) => navigate(item.href ?? "/")}
      />
      <main className="content">
        {route.page === "chart" && <ChartPage navigate={navigate} />}
        {route.page === "lab" && (
          <BacktestsPage search={url.search} navigate={navigate} />
        )}
        {route.page === "backtest" && (
          <BacktestPage key={route.id} id={route.id} navigate={navigate} />
        )}
        {route.page === "forward" && <ForwardTestsPage navigate={navigate} />}
        {route.page === "forwardTest" && (
          <ForwardTestPage key={route.id} id={route.id} navigate={navigate} />
        )}
      </main>
    </div>
  );
}

function ChartPage({ navigate }: { navigate: (path: string) => void }) {
  const [key, setKey] = useState(keyFromURL);
  const [symbol, input] = useState(key.symbol);
  const [invalid, setInvalid] = useState("");
  useEffect(() => {
    const back = () => {
      const next = keyFromURL();
      setKey(next);
      input(next.symbol);
      setInvalid("");
    };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, []);
  function open(next: Key) {
    const parsed = chartKey.safeParse(next);
    if (!parsed.success) {
      setInvalid("Enter a market symbol such as AAPL or EUR/USD.");
      return;
    }
    const value = parsed.data;
    setInvalid("");
    input(value.symbol);
    setKey(value);
    const params = new URLSearchParams(location.search);
    params.set("symbol", value.symbol);
    params.set("interval", value.interval);
    navigate("/?" + params);
  }
  return (
    <>
      <section className="toolbar">
        <h1>Market charts</h1>
        <div className="controls">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              open({ ...key, symbol });
            }}
          >
            <label htmlFor="symbol">Symbol</label>
            <Input
              id="symbol"
              value={symbol}
              onChange={(e) => input(e.target.value)}
              maxLength={48}
            />
            <Button variant="default">
              <ChartCandlestick aria-hidden="true" />
              Open chart
            </Button>
          </form>
          <div className="intervals" aria-label="Timeframe">
            {intervals.map((i) => (
              <Button
                variant="ghost"
                key={i}
                aria-pressed={key.interval === i}
                onClick={() => open({ ...key, interval: i })}
              >
                {intervalLabels[i]}
              </Button>
            ))}
          </div>
        </div>
      </section>
      {invalid && <p role="alert">{invalid}</p>}
      <Workspace
        key={key.symbol + "|" + key.interval}
        chart={key}
        navigate={navigate}
      />
    </>
  );
}
function Workspace({
  chart,
  navigate,
}: {
  chart: Key;
  navigate: (path: string) => void;
}) {
  const [market, setMarket] = useState<Market | null>(null),
    [rows, setRows] = useState<Saved[]>([]);
  const [error, setError] = useState(""),
    [retry, refresh] = useState(0);
  const [mode, setMode] = useState<"pan" | "level" | "trend">("pan"),
    [draft, setDraft] = useState<Anchor | null>(null);
  const [busy, setBusy] = useState(false),
    lock = useRef(false);
  const [drawingRevision, refreshDrawings] = useState(0);
  useHostChanges(() => refreshDrawings((i) => i + 1));
  useChatContext({
    label: "Chart",
    record: {
      type: "chart",
      id: chart.symbol + "|" + chart.interval,
      label: chart.symbol + " " + chart.interval,
    },
  });
  useEffect(() => {
    const controller = new AbortController(),
      q = "?" + new URLSearchParams(chart);
    setError("");
    request<Market>("/api/candles" + q, { signal: controller.signal })
      .then((m) => {
        if (!controller.signal.aborted) setMarket(m);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [chart, retry]);
  useEffect(() => {
    const controller = new AbortController();
    loadDrawings("?" + new URLSearchParams(chart), controller.signal)
      .then((r) => {
        if (!controller.signal.aborted) setRows(r);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [chart, retry, drawingRevision]);
  async function mutate(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save your change.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function point(a: Anchor) {
    if (mode === "pan" || lock.current) return;
    if (mode === "trend" && !draft) {
      setDraft(a);
      return;
    }
    const drawing: Drawing =
      mode === "trend" && draft
        ? { kind: "trend", a: draft, b: a }
        : { kind: "level", a };
    void mutate(async () => {
      const saved = await request<Saved>("/api/drawings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...chart, drawing }),
      });
      setRows((old) => [...old, saved]);
      setDraft(null);
    });
  }
  function remove(id: string) {
    void mutate(async () => {
      await request("/api/drawings/" + id, { method: "DELETE" });
      setRows((old) => old.filter((r) => r.id !== id));
    });
  }
  const last = market?.bars.at(-1),
    prev = market?.bars.at(-2);
  return (
    <div className="layout">
      <section className="panel">
        <div className="heading">
          <div>
            <small>
              {market?.exchange || "Market"} · {intervalLabels[chart.interval]}
            </small>
            <h2>{chart.symbol}</h2>
          </div>
          {last && (
            <div className="quote">
              <strong>
                {fmt(last.close)} <small>{market?.currency}</small>
              </strong>
              {prev && (
                <small className={last.close >= prev.close ? "rise" : "fall"}>
                  {last.close >= prev.close ? "+" : ""}
                  {fmt(Number((last.close - prev.close).toFixed(6)))} vs
                  previous close
                </small>
              )}
            </div>
          )}
        </div>
        {last && (
          <div className="ohlc">
            {(["open", "high", "low", "close"] as const).map((k) => (
              <span key={k}>
                {k} <b>{fmt(last[k])}</b>
              </span>
            ))}
          </div>
        )}
        {error && (
          <p className="error" role="alert">
            {error}{" "}
            {!market && (
              <Button variant="ghost" onClick={() => refresh((i) => i + 1)}>
                Retry
              </Button>
            )}
          </p>
        )}
        {market ? (
          <Chart
            market={market}
            drawings={rows}
            draft={draft}
            onPoint={point}
          />
        ) : (
          !error && (
            <div className="loading" role="status">
              <span className="sr-only">Loading candles…</span>
            </div>
          )
        )}
        <footer>
          <a href="https://twelvedata.com">Twelve Data</a>
          <a href="https://www.tradingview.com/">
            TradingView Lightweight Charts™ · Copyright © 2025 TradingView,
            Inc.
          </a>
          {last && (
            <span>
              Last bar ·{" "}
              {new Date(last.time * 1000)
                .toISOString()
                .slice(0, 16)
                .replace("T", " ")}{" "}
              UTC
            </span>
          )}
        </footer>
      </section>
      <aside className="drawing-panel">
        <h2>Drawing tools</h2>
        <div className="tools">
          {(["pan", "level", "trend"] as const).map((tool) => (
            <Button
              variant="ghost"
              key={tool}
              disabled={!market || busy}
              aria-pressed={mode === tool}
              onClick={() => {
                setMode(tool);
                setDraft(null);
              }}
            >
              {
                {
                  pan: "Pan & zoom",
                  level: "Price level",
                  trend: "Trend line",
                }[tool]
              }
            </Button>
          ))}
        </div>
        <p role="status">
          {busy
            ? "Saving…"
            : mode === "level"
              ? "Click the chart at your price level."
              : mode === "trend"
                ? draft
                  ? "Click the ending candle."
                  : "Click the starting candle."
                : "Drag to pan. Scroll or pinch to zoom."}
        </p>
        {mode !== "pan" && market && last && (
          <details className="coordinate-entry" key={mode}>
            <summary>Enter coordinates</summary>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const fields = new FormData(e.currentTarget);
                const time =
                  Date.parse(String(fields.get("time")) + "Z") / 1000;
                if (!market.bars.some((b) => b.time === time)) {
                  setError(
                    "Use the UTC opening time of a candle on this chart.",
                  );
                  return;
                }
                point({ time, price: Number(fields.get("price")) });
              }}
            >
              <label>
                Candle time (UTC)
                <Input
                  type="datetime-local"
                  name="time"
                  required
                  defaultValue={new Date(last.time * 1000)
                    .toISOString()
                    .slice(0, 16)}
                />
              </label>
              <label>
                Price
                <Input
                  type="number"
                  step="any"
                  name="price"
                  required
                  defaultValue={last.close}
                />
              </label>
              <Button type="submit" disabled={busy}>
                {mode === "level"
                  ? "Save level"
                  : draft
                    ? "Save trend line"
                    : "Set start"}
              </Button>
            </form>
          </details>
        )}
        <h2>
          Saved drawings <span>{rows.length}</span>
        </h2>
        {!rows.length ? (
          <p>Choose a drawing tool to mark this chart.</p>
        ) : (
          <ul>
            {rows
              .slice()
              .reverse()
              .map((d) => (
                <li key={d.id}>
                  <div>
                    <b>{d.kind === "level" ? "Price level" : "Trend line"}</b>
                    <small>
                      {fmt(d.a.price)}
                      {d.kind === "trend" ? " → " + fmt(d.b.price) : ""}
                    </small>
                  </div>
                  <Button
                    variant="ghost"
                    disabled={busy}
                    onClick={() => remove(d.id)}
                    aria-label={"Remove " + d.kind + " at " + d.a.price}
                  >
                    Remove
                  </Button>
                </li>
              ))}
          </ul>
        )}
        <LabSummary
          symbol={chart.symbol}
          interval={chart.interval}
          navigate={navigate}
        />
      </aside>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
