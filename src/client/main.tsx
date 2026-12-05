import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Chart } from "./Chart";
import {
  chartKey,
  intervals,
  type Market,
  type Anchor,
  type Drawing,
  type Saved,
} from "../shared";
import "./style.css";

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, options);
  const result = await res.json();
  if (!res.ok)
    throw new Error(
      typeof result === "object" &&
      result &&
      "error" in result &&
      typeof result.error === "string"
        ? result.error
        : "Request failed. Please retry.",
    );
  return result as T;
}
const fmt = (n: number) =>
  n.toLocaleString("en-US", { maximumFractionDigits: 8 });
const intervalLabels = {
  "15min": "15m",
  "1h": "1h",
  "1day": "1D",
  "1week": "1W",
};
type Key = ReturnType<typeof chartKey.parse>;
function keyFromURL(): Key {
  const parsed = chartKey.safeParse(
    Object.fromEntries(new URLSearchParams(location.search)),
  );
  return parsed.success ? parsed.data : { symbol: "AAPL", interval: "1day" };
}
function App() {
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
    history.pushState(null, "", "?" + new URLSearchParams(value));
  }
  return (
    <main>
      <header>
        <span className="brand">
          <b aria-hidden="true">⌁</b>OpenCharts
        </span>
        <span className="workspace">Chart workspace</span>
      </header>
      <div className="controls">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            open({ ...key, symbol });
          }}
        >
          <label htmlFor="symbol">Symbol</label>
          <input
            id="symbol"
            value={symbol}
            onChange={(e) => input(e.target.value)}
            maxLength={48}
          />
          <button>Open chart</button>
        </form>
        <div className="intervals" aria-label="Timeframe">
          {intervals.map((i) => (
            <button
              key={i}
              aria-pressed={key.interval === i}
              onClick={() => open({ ...key, interval: i })}
            >
              {intervalLabels[i]}
            </button>
          ))}
        </div>
      </div>
      {invalid && <p role="alert">{invalid}</p>}
      <Workspace key={key.symbol + "|" + key.interval} chart={key} />
    </main>
  );
}
function Workspace({ chart }: { chart: Key }) {
  const [market, setMarket] = useState<Market | null>(null),
    [rows, setRows] = useState<Saved[]>([]);
  const [error, setError] = useState(""),
    [retry, refresh] = useState(0);
  const [mode, setMode] = useState<"pan" | "level" | "trend">("pan"),
    [draft, setDraft] = useState<Anchor | null>(null);
  const [busy, setBusy] = useState(false),
    lock = useRef(false);
  useEffect(() => {
    const controller = new AbortController(),
      q = "?" + new URLSearchParams(chart);
    setError("");
    Promise.all([
      request<Market>("/api/candles" + q, { signal: controller.signal }),
      request<Saved[]>("/api/drawings" + q, { signal: controller.signal }),
    ])
      .then(([m, r]) => {
        if (!controller.signal.aborted) {
          setMarket(m);
          setRows(r);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [chart, retry]);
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
            <h1>{chart.symbol}</h1>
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
              <button onClick={() => refresh((i) => i + 1)}>Retry</button>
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
              Loading candles…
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
      <aside>
        <h2>Drawing tools</h2>
        <div className="tools">
          {(["pan", "level", "trend"] as const).map((tool) => (
            <button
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
            </button>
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
                  <button
                    disabled={busy}
                    onClick={() => remove(d.id)}
                    aria-label={"Remove " + d.kind + " at " + d.a.price}
                  >
                    Remove
                  </button>
                </li>
              ))}
          </ul>
        )}
      </aside>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
