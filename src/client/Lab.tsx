import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  openChat,
  useChatCommands,
  useChatContext,
  useHasChat,
  useHostChanges,
} from "@clawnify/app/client";
import {
  ArrowLeft,
  CircleCheck,
  CircleX,
  FlaskConical,
  Play,
  Sparkles,
} from "lucide-react";
import {
  conditionText,
  presets,
  stopText,
} from "../lab/describe";
import {
  maxYears,
  passBarSchema,
  settingsSchema,
  strategySchema,
  type Check,
  type Metrics,
  type PassBar,
  type Settings,
  type Strategy,
  type Trade,
  type Verdict,
} from "../lab/spec";
import { defaultSymbol, intervals } from "../shared";
import { LabChart } from "./LabChart";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogTrigger,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./components/ui/dialog";
import { fmt, request } from "./lib/request";

type Navigate = (path: string) => void;
type Summary = {
  id: string;
  name: string;
  symbol: string;
  interval: string;
  verdict: Verdict;
  checks: Check[];
  development: Metrics;
  held_back: Metrics | null;
  created_at: number;
};
type Detail = Summary & {
  strategy: Strategy;
  settings: Settings;
  bar: PassBar;
  equity: [number, number][];
  forward_test_id: string | null;
};
type Attempts = { total: number; passed: number };
type Page<T> = { items: T[]; total: number; page: number; limit: number };
type Forward = {
  id: string;
  backtest_id: string;
  name: string;
  symbol: string;
  interval: string;
  started_at: number;
  checked_at: number | null;
  latest: Metrics | null;
  created_at: number;
};
type ForwardDetail = Forward & {
  strategy: Strategy;
  settings: Settings;
  bar: PassBar;
  candles: number;
  trades: Trade[];
};

export const intervalLabels: Record<string, string> = {
  "15min": "15m",
  "1h": "1h",
  "1day": "1D",
  "1week": "1W",
};
const chartLabel = (symbol: string, interval: string) =>
  `${symbol} · ${intervalLabels[interval] ?? interval}`;
const signed = (n: number, digits = 1) =>
  (n > 0 ? "+" : n < 0 ? "−" : "") + Math.abs(n).toFixed(digits) + "%";
const day = (t: number) =>
  new Date(t * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
const stamp = (t: number) =>
  new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ");
function ago(t: number) {
  const s = Date.now() / 1000 - t;
  if (s < 90) return "just now";
  if (s < 5400) return Math.round(s / 60) + " minutes ago";
  if (s < 129600) return Math.round(s / 3600) + " hours ago";
  return Math.round(s / 86400) + " days ago";
}
function profitFactor(m: Metrics) {
  if (m.profit_factor !== null) return m.profit_factor.toFixed(2);
  return m.trades && m.gross_profit > 0 ? "No losses" : "–";
}

function useFetch<T>(url: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useHostChanges(() => setRevision((r) => r + 1));
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    setError("");
    request<T>(url, { signal: controller.signal })
      .then((d) => !controller.signal.aborted && setData(d))
      .catch((e) => !controller.signal.aborted && setError(e.message));
    return () => controller.abort();
  }, [url, revision]);
  return { data, error, reload: () => setRevision((r) => r + 1) };
}

const verdictText: Record<Verdict, string> = {
  pass: "Passed",
  fail: "Failed",
  held_back_fail: "Failed held-back",
};
const verdictTone: Record<Verdict, string> = {
  pass: "success",
  fail: "danger",
  held_back_fail: "warning",
};
function VerdictBadge({ verdict }: { verdict: Verdict }) {
  return (
    <span className="badge" data-tone={verdictTone[verdict]}>
      {verdictText[verdict]}
    </span>
  );
}

function Link({
  href,
  navigate,
  children,
  className,
  label,
}: {
  href: string;
  navigate: Navigate;
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  return (
    <a
      href={href}
      className={className}
      aria-label={label}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navigate(href);
      }}
    >
      {children}
    </a>
  );
}

function Pager({
  page,
  limit,
  total,
  onPage,
}: {
  page: number;
  limit: number;
  total: number;
  onPage: (page: number) => void;
}) {
  if (total <= limit) return null;
  const first = (page - 1) * limit + 1,
    last = Math.min(total, page * limit);
  return (
    <div className="pager">
      <span>
        {first}–{last} of {total}
      </span>
      <Button
        variant="ghost"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        Previous
      </Button>
      <Button
        variant="ghost"
        disabled={last >= total}
        onClick={() => onPage(page + 1)}
      >
        Next
      </Button>
    </div>
  );
}

const findPrompt = (symbol: string, interval: string) =>
  `Find 3 strategies for ${symbol} on ${intervalLabels[interval] ?? interval} candles that pass the backtest bar. ` +
  "Give each one trend indicator, two confirmation indicators and a volatility filter, a stop on ATR and a fixed reward-to-risk. " +
  "Test each on 2 years with 0.1% fees and 0.1% slippage. After a failure change the indicators and try again; " +
  "stop when 3 pass or after 30 attempts, and tell me how many you tried.";

// ---------------------------------------------------------------------------
// Backtests list

export function BacktestsPage({
  search,
  navigate,
}: {
  search: string;
  navigate: Navigate;
}) {
  const params = new URLSearchParams(search);
  const symbol = params.get("symbol") ?? "",
    interval = params.get("interval") ?? "",
    verdict = params.get("verdict") ?? "",
    page = Number(params.get("page")) || 1;
  const q = new URLSearchParams({ page: String(page), limit: "25" });
  if (symbol) q.set("symbol", symbol);
  if (interval) q.set("interval", interval);
  if (verdict) q.set("verdict", verdict);
  const { data, error, reload } = useFetch<
    Page<Summary> & { attempts: Attempts }
  >("/api/backtests?" + q);
  const [creating, setCreating] = useState(false);
  const hasChat = useHasChat();
  const target = { symbol: symbol || defaultSymbol, interval: interval || "1h" };
  useChatCommands([
    {
      id: "find-strategies",
      label: "Find strategies",
      description: `Test variations on ${chartLabel(target.symbol, target.interval)}`,
      prompt: findPrompt(target.symbol, target.interval),
    },
    {
      id: "review-backtests",
      label: "Review backtests",
      prompt:
        "Look at my latest backtests and tell me which passed, how many attempts it took, and what the failures have in common.",
    },
  ]);
  const go = (next: Record<string, string>) => {
    const p = new URLSearchParams(search);
    for (const [k, v] of Object.entries(next)) v ? p.set(k, v) : p.delete(k);
    if (!("page" in next)) p.delete("page");
    navigate("/lab" + (p.size ? "?" + p : ""));
  };
  const filtered = !!(symbol || interval || verdict);
  return (
    <>
      <header className="toolbar">
        <h1>
          Backtests {data && <span className="count">{data.total}</span>}
        </h1>
        <Button variant="default" onClick={() => setCreating(true)}>
          <FlaskConical aria-hidden="true" />
          New backtest
        </Button>
      </header>
      {(data?.attempts.total || filtered) && (
        <div className="viewbar">
          {symbol && (
            <Button
              variant="ghost"
              onClick={() => go({ symbol: "", interval: "" })}
              aria-label={`Show every chart, not only ${chartLabel(symbol, interval)}`}
            >
              {chartLabel(symbol, interval)} ✕
            </Button>
          )}
          <div className="segments" aria-label="Result">
            {(
              [
                ["", "All results"],
                ["pass", "Passed"],
                ["fail", "Failed"],
                ["held_back_fail", "Failed held-back"],
              ] as const
            ).map(([v, label]) => (
              <Button
                key={v}
                variant="ghost"
                aria-pressed={verdict === v}
                onClick={() => go({ verdict: v })}
              >
                {label}
              </Button>
            ))}
          </div>
          {data && (
            <span className="attempts">
              {data.attempts.passed} of {data.attempts.total} passed
              {symbol ? ` on ${chartLabel(symbol, interval)}` : ""}
            </span>
          )}
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}{" "}
          <Button variant="ghost" onClick={reload}>
            Retry
          </Button>
        </p>
      )}
      {!data && !error && <TableSkeleton />}
      {data && !data.items.length && !filtered && (
        <div className="empty">
          <h2>Find a strategy worth trading</h2>
          <p>
            Each strategy is tested on two years of candles with fees and
            slippage, then on months it was never tuned on. Every attempt is
            kept, so a pass shows how many tries it took.
          </p>
          {hasChat && (
            <div className="starters">
              {[
                ["Find 3 for BTC/USD 1h", findPrompt("BTC/USD", "1h")],
                [
                  `Find 3 for ${defaultSymbol} 1h`,
                  findPrompt(defaultSymbol, "1h"),
                ],
                [
                  "Test a breakout on EUR/USD 1h",
                  "Backtest a 50-candle breakout with an ADX filter on EUR/USD 1h over 2 years, then explain the result.",
                ],
              ].map(([label, prompt]) => (
                <Button
                  key={label}
                  variant="secondary"
                  onClick={() => openChat(prompt)}
                >
                  <Sparkles aria-hidden="true" />
                  {label}
                </Button>
              ))}
            </div>
          )}
          {hasChat && <span className="or">or</span>}
          <Button variant="secondary" onClick={() => setCreating(true)}>
            Set one up yourself
          </Button>
        </div>
      )}
      {data && !data.items.length && filtered && (
        <div className="empty">
          <p>No backtests match these filters.</p>
          <Button variant="secondary" onClick={() => navigate("/lab")}>
            Clear filters
          </Button>
        </div>
      )}
      {data && !!data.items.length && (
        <div className="table-wrap">
          <table className="grid-table">
            <thead>
              <tr>
                <th>Strategy</th>
                <th>Chart</th>
                <th className="num">Trades</th>
                <th className="num">Profit factor</th>
                <th className="num">Drawdown</th>
                <th className="num">Return</th>
                <th className="num">Held back</th>
                <th>Result</th>
                <th>Tested</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((b) => (
                <tr key={b.id}>
                  <td className="name">
                    <Link href={"/lab/" + b.id} navigate={navigate}>
                      {b.name}
                    </Link>
                  </td>
                  <td>{chartLabel(b.symbol, b.interval)}</td>
                  <td className="num">{b.development.trades}</td>
                  <td className="num">{profitFactor(b.development)}</td>
                  <td className="num">{b.development.max_drawdown_pct.toFixed(1)}%</td>
                  <td className="num">{signed(b.development.net_return_pct)}</td>
                  <td className="num">
                    {b.held_back ? signed(b.held_back.net_return_pct) : "–"}
                  </td>
                  <td>
                    <VerdictBadge verdict={b.verdict} />
                  </td>
                  <td className="muted">{ago(b.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager
            page={data.page}
            limit={data.limit}
            total={data.total}
            onPage={(p) => go({ page: String(p) })}
          />
        </div>
      )}
      <NewBacktest
        open={creating}
        onOpenChange={setCreating}
        initial={{ symbol: target.symbol, interval: target.interval }}
        onCreated={(id) => navigate("/lab/" + id)}
      />
    </>
  );
}

function TableSkeleton() {
  return (
    <div className="table-wrap" role="status">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="skeleton-row" />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// One backtest

async function loadTrades(url: string, signal: AbortSignal, max: number) {
  const out: Trade[] = [];
  for (let page = 1; out.length < max; page++) {
    const r = await request<Page<Trade>>(`${url}?page=${page}&limit=100`, {
      signal,
    });
    out.push(...r.items);
    if (!r.items.length || page * 100 >= r.total) break;
  }
  return out;
}

export function BacktestPage({ id, navigate }: { id: string; navigate: Navigate }) {
  const { data: b, error } = useFetch<Detail>("/api/backtests/" + id);
  const [tradePage, setTradePage] = useState(1);
  const trades = useFetch<Page<Trade>>(
    `/api/backtests/${id}/trades?page=${tradePage}&limit=25`,
  );
  const [markers, setMarkers] = useState<Trade[]>([]);
  const [variant, setVariant] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    loadTrades(`/api/backtests/${id}/trades`, controller.signal, 1000)
      .then((t) => !controller.signal.aborted && setMarkers(t))
      .catch(() => {});
    return () => controller.abort();
  }, [id]);
  useChatContext({
    label: "Backtest",
    record: { type: "backtest", id, label: b?.name ?? "Backtest" },
  });
  useChatCommands(
    b
      ? [
          {
            id: "explain-backtest",
            label: "Explain this backtest",
            prompt: `Explain why the backtest "${b.name}" ${verdictText[b.verdict].toLowerCase()}, and suggest one change worth testing.`,
          },
          {
            id: "test-variant",
            label: "Test a variant",
            prompt: `Backtest a variant of "${b.name}" on ${chartLabel(b.symbol, b.interval)} with one indicator changed, and compare the two.`,
          },
        ]
      : [],
  );
  const mark = useMemo(
    () =>
      b?.held_back ? { time: b.held_back.start, label: "Held back" } : undefined,
    [b],
  );
  if (error)
    return (
      <p className="error page-error" role="alert">
        {error}
      </p>
    );
  if (!b) return <TableSkeleton />;
  const m = b.development,
    h = b.held_back;
  async function startForward() {
    setBusy(true);
    setActionError("");
    try {
      const f = await request<Forward>("/api/forward-tests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ backtest_id: b!.id }),
      });
      navigate("/forward/" + f.id);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Could not start it.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <header className="toolbar">
        <div className="crumbs">
          <Link href="/lab" navigate={navigate} label="Back to backtests">
            <ArrowLeft aria-hidden="true" />
          </Link>
          <h1>{b.name}</h1>
          <VerdictBadge verdict={b.verdict} />
        </div>
        <div className="actions">
          <Button variant={b.verdict === "pass" ? "secondary" : "default"} onClick={() => setVariant(true)}>
            Test a variant
          </Button>
          {b.verdict === "pass" &&
            (b.forward_test_id ? (
              <Button
                variant="secondary"
                onClick={() => navigate("/forward/" + b.forward_test_id)}
              >
                Open forward test
              </Button>
            ) : (
              <Button variant="default" disabled={busy} onClick={startForward}>
                <Play aria-hidden="true" />
                Start forward test
              </Button>
            ))}
        </div>
      </header>
      <div className="page">
        {actionError && (
          <p className="error" role="alert">
            {actionError}
          </p>
        )}
        <p className="meta">
          <Link
            href={`/lab?symbol=${encodeURIComponent(b.symbol)}&interval=${b.interval}`}
            navigate={navigate}
          >
            {chartLabel(b.symbol, b.interval)}
          </Link>{" "}
          · {day(m.start)} to {day((h ?? m).end)} · tested {ago(b.created_at)}
        </p>
        <div className="tiles">
          <Tile label="Trades" value={String(m.trades)} meta={h ? `${h.trades} held back` : ""} />
          <Tile label="Profit factor" value={profitFactor(m)} meta={h ? `${profitFactor(h)} held back` : ""} />
          <Tile label="Max drawdown" value={m.max_drawdown_pct.toFixed(1) + "%"} meta={h ? `${h.max_drawdown_pct.toFixed(1)}% held back` : ""} />
          <Tile label="Return" value={signed(m.net_return_pct)} meta={`Buy and hold ${signed(m.buy_hold_pct)}`} />
        </div>
        <div className="cards">
          <section className="card">
            <h2>Pass bar</h2>
            <ul className="rows">
              {b.checks.map((c) => (
                <li key={c.key}>
                  {c.ok ? (
                    <CircleCheck className="ok" aria-hidden="true" />
                  ) : (
                    <CircleX className="bad" aria-hidden="true" />
                  )}
                  <span>{c.label}</span>
                  <span className="value">{checkValue(c, m, h)}</span>
                  <span className="badge" data-tone={c.ok ? "success" : "danger"}>
                    {c.ok ? "Pass" : "Fail"}
                  </span>
                </li>
              ))}
            </ul>
            <p className="note">
              The bar applies to {day(m.start)} to {day(m.end)}.{" "}
              {h
                ? `The last ${b.settings.held_back_pct}% of the period, from ${day(h.start)}, was held back and only checked once the bar was met.`
                : "Nothing was held back."}
            </p>
          </section>
          <Rules strategy={b.strategy} settings={b.settings} />
        </div>
        <section className="card">
          <h2>Trades on the chart</h2>
          <p className="note">
            Arrows mark entries, dots mark exits (green won, red lost). The line
            below is the account, starting at 10,000.
          </p>
          <LabChart
            symbol={b.symbol}
            interval={b.interval}
            from={m.start}
            to={(h ?? m).end}
            trades={markers}
            mark={mark}
            equity={b.equity}
          />
        </section>
        <TradesCard
          trades={trades.data}
          error={trades.error}
          onPage={setTradePage}
        />
      </div>
      <NewBacktest
        open={variant}
        onOpenChange={setVariant}
        initial={{
          symbol: b.symbol,
          interval: b.interval,
          name: b.name + " (variant)",
          strategy: b.strategy,
          settings: b.settings,
          bar: b.bar,
        }}
        onCreated={(next) => navigate("/lab/" + next)}
      />
    </>
  );
}

function checkValue(c: Check, m: Metrics, h: Metrics | null) {
  if (c.key === "trades") return String(m.trades);
  if (c.key === "drawdown") return m.max_drawdown_pct.toFixed(1) + "%";
  if (c.key === "profit_factor") return profitFactor(m);
  return h ? `${profitFactor(h)}, ${h.max_drawdown_pct.toFixed(1)}%` : "";
}

function Tile({ label, value, meta }: { label: string; value: string; meta: string }) {
  return (
    <div className="tile">
      <strong>{value}</strong>
      <span>{label}</span>
      <small>{meta}</small>
    </div>
  );
}

function Rules({ strategy, settings }: { strategy: Strategy; settings: Settings }) {
  return (
    <section className="card">
      <h2>Rules</h2>
      <ul className="rows rules">
        {strategy.long && (
          <li>
            <span className="label">Buy when</span>
            <span>{strategy.long.map(conditionText).join(", and ")}</span>
          </li>
        )}
        {strategy.short && (
          <li>
            <span className="label">Sell short when</span>
            <span>{strategy.short.map(conditionText).join(", and ")}</span>
          </li>
        )}
        <li>
          <span className="label">Stop</span>
          <span>{stopText(strategy)}</span>
        </li>
        <li>
          <span className="label">Target</span>
          <span>{strategy.reward_risk} × the stop distance</span>
        </li>
        <li>
          <span className="label">Costs</span>
          <span>
            {settings.fee_pct}% fee and {settings.slippage_pct}% slippage on every fill
          </span>
        </li>
        <li>
          <span className="label">Risk</span>
          <span>
            {settings.risk_pct}% of the account per trade, at most{" "}
            {settings.max_leverage}× leverage
          </span>
        </li>
      </ul>
      <p className="note">
        Rules are read when a candle closes and orders fill at the next open.
        When one candle reaches both the stop and the target, the stop counts.
      </p>
    </section>
  );
}

function TradesCard({
  trades,
  error,
  onPage,
  title = "Trades",
  live = false,
}: {
  trades: Page<Trade> | null;
  error: string;
  onPage?: (page: number) => void;
  title?: string;
  // A forward test's last trade can still be open; a backtest's last one
  // was closed at the end of the tested period.
  live?: boolean;
}) {
  return (
    <section className="card">
      <h2>
        {title} {trades && <span className="count">{trades.total}</span>}
      </h2>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {trades && !trades.items.length && <p className="note">No trades yet.</p>}
      {trades && !!trades.items.length && (
        <div className="table-wrap">
          <table className="grid-table">
            <thead>
              <tr>
                <th>Side</th>
                <th>Opened (UTC)</th>
                <th className="num">Entry</th>
                <th>Closed (UTC)</th>
                <th className="num">Exit</th>
                <th>Exit by</th>
                <th className="num">R</th>
                <th className="num">P&amp;L</th>
              </tr>
            </thead>
            <tbody>
              {trades.items.map((t) => (
                <tr key={t.entry_time}>
                  <td>{t.side === "long" ? "Long" : "Short"}</td>
                  <td>{stamp(t.entry_time)}</td>
                  <td className="num">{fmt(Number(t.entry_price.toPrecision(7)))}</td>
                  <td>{t.exit === "end" && live ? "–" : stamp(t.exit_time)}</td>
                  <td className="num">{fmt(Number(t.exit_price.toPrecision(7)))}</td>
                  <td>
                    {t.exit === "stop"
                      ? "Stop"
                      : t.exit === "target"
                        ? "Target"
                        : live
                          ? "Still open"
                          : "End of test"}
                  </td>
                  <td className={"num " + (t.r > 0 ? "rise" : "fall")}>
                    {t.r > 0 ? "+" : "−"}
                    {Math.abs(t.r).toFixed(2)}
                  </td>
                  <td className={"num " + (t.pnl > 0 ? "rise" : "fall")}>
                    {t.pnl > 0 ? "+" : "−"}
                    {fmt(Math.abs(Math.round(t.pnl * 100) / 100))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {onPage && (
            <Pager
              page={trades.page}
              limit={trades.limit}
              total={trades.total}
              onPage={onPage}
            />
          )}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Forward tests

export function ForwardTestsPage({ navigate }: { navigate: Navigate }) {
  const [page, setPage] = useState(1);
  const { data, error } = useFetch<Page<Forward>>(
    `/api/forward-tests?page=${page}&limit=25`,
  );
  useChatCommands([
    {
      id: "check-forward",
      label: "Check forward tests",
      prompt:
        "Check each of my forward tests on the latest candles and tell me which are still making money and which have stopped working.",
    },
  ]);
  return (
    <>
      <header className="toolbar">
        <h1>
          Forward tests {data && <span className="count">{data.total}</span>}
        </h1>
      </header>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!data && !error && <TableSkeleton />}
      {data && !data.items.length && (
        <div className="empty">
          <h2>Nothing is forward testing yet</h2>
          <p>
            A forward test freezes a strategy that passed its backtest and
            scores it only on candles that close after that moment. Give it
            about three months before trusting it.
          </p>
          <Button variant="secondary" onClick={() => navigate("/lab?verdict=pass")}>
            Open passed backtests
          </Button>
        </div>
      )}
      {data && !!data.items.length && (
        <div className="table-wrap">
          <table className="grid-table">
            <thead>
              <tr>
                <th>Strategy</th>
                <th>Chart</th>
                <th>Frozen</th>
                <th className="num">Trades</th>
                <th className="num">Profit factor</th>
                <th className="num">Return</th>
                <th className="num">Drawdown</th>
                <th>Checked</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((f) => (
                <tr key={f.id}>
                  <td className="name">
                    <Link href={"/forward/" + f.id} navigate={navigate}>
                      {f.name}
                    </Link>
                  </td>
                  <td>{chartLabel(f.symbol, f.interval)}</td>
                  <td>{day(f.started_at)}</td>
                  <td className="num">{f.latest?.trades ?? 0}</td>
                  <td className="num">{f.latest ? profitFactor(f.latest) : "–"}</td>
                  <td className="num">
                    {f.latest ? signed(f.latest.net_return_pct) : "–"}
                  </td>
                  <td className="num">
                    {f.latest ? f.latest.max_drawdown_pct.toFixed(1) + "%" : "–"}
                  </td>
                  <td className="muted">
                    {f.checked_at ? ago(f.checked_at) : "Not yet"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager page={data.page} limit={data.limit} total={data.total} onPage={setPage} />
        </div>
      )}
    </>
  );
}

export function ForwardTestPage({ id, navigate }: { id: string; navigate: Navigate }) {
  const { data: f, error } = useFetch<ForwardDetail>("/api/forward-tests/" + id);
  const [stopError, setStopError] = useState("");
  useChatContext({
    label: "Forward test",
    record: { type: "forward_test", id, label: f?.name ?? "Forward test" },
  });
  const mark = useMemo(
    () => (f ? { time: f.started_at, label: "Frozen" } : undefined),
    [f],
  );
  if (error)
    return (
      <p className="error page-error" role="alert">
        {error}
      </p>
    );
  if (!f) return <TableSkeleton />;
  const m = f.latest,
    days = Math.floor((Date.now() / 1000 - f.started_at) / 86400);
  async function stop() {
    try {
      await request("/api/forward-tests/" + id, { method: "DELETE" });
      navigate("/forward");
    } catch (e) {
      setStopError(e instanceof Error ? e.message : "Could not stop it.");
    }
  }
  return (
    <>
      <header className="toolbar">
        <div className="crumbs">
          <Link href="/forward" navigate={navigate} label="Back to forward tests">
            <ArrowLeft aria-hidden="true" />
          </Link>
          <h1>{f.name}</h1>
        </div>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="secondary">Stop forward test</Button>
          </AlertDialogTrigger>
          <AlertDialogContent
            title={`Stop forward testing ${f.name}?`}
            description="Its results since it was frozen are removed. The backtest stays, and you can start a new forward test from it."
          >
            <AlertDialogCancel asChild>
              <Button variant="ghost">Cancel</Button>
            </AlertDialogCancel>
            <AlertDialogAction asChild>
              <Button variant="danger" onClick={stop}>
                Stop forward test
              </Button>
            </AlertDialogAction>
          </AlertDialogContent>
        </AlertDialog>
      </header>
      <div className="page">
        {stopError && (
          <p className="error" role="alert">
            {stopError}
          </p>
        )}
        <p className="meta">
          {chartLabel(f.symbol, f.interval)} · frozen {day(f.started_at)} · day{" "}
          {days} of the 90 to wait ·{" "}
          <Link href={"/lab/" + f.backtest_id} navigate={navigate}>
            Open the backtest
          </Link>
        </p>
        <div className="tiles">
          <Tile label="Trades" value={String(m?.trades ?? 0)} meta={`${f.candles} new candles`} />
          <Tile label="Profit factor" value={m ? profitFactor(m) : "–"} meta={`Bar ${f.bar.min_profit_factor}`} />
          <Tile label="Max drawdown" value={m ? m.max_drawdown_pct.toFixed(1) + "%" : "–"} meta={`Bar ${f.bar.max_drawdown_pct}%`} />
          <Tile label="Return" value={m ? signed(m.net_return_pct) : "–"} meta={m ? `Buy and hold ${signed(m.buy_hold_pct)}` : "No candles yet"} />
        </div>
        <section className="card">
          <h2>Trades since it was frozen</h2>
          <LabChart
            symbol={f.symbol}
            interval={f.interval}
            from={f.started_at - 120 * intervalSeconds(f.interval)}
            to={Math.floor(Date.now() / 1000)}
            trades={f.trades}
            mark={mark}
          />
        </section>
        <TradesCard
          title="Latest trades"
          live
          trades={{ items: f.trades, total: f.trades.length, page: 1, limit: 100 }}
          error=""
        />
        <Rules strategy={f.strategy} settings={f.settings} />
      </div>
    </>
  );
}

const intervalSeconds = (i: string) =>
  ({ "15min": 900, "1h": 3600, "1day": 86400, "1week": 604800 })[i] ?? 3600;

// ---------------------------------------------------------------------------
// The chart page's summary of its backtests

export function LabSummary({
  symbol,
  interval,
  navigate,
}: {
  symbol: string;
  interval: string;
  navigate: Navigate;
}) {
  const q = new URLSearchParams({ symbol, interval, limit: "1" });
  const { data } = useFetch<Page<Summary> & { attempts: Attempts }>(
    "/api/backtests?" + q,
  );
  const hasChat = useHasChat();
  const href = "/lab?" + new URLSearchParams({ symbol, interval });
  return (
    <div className="lab-summary">
      <h2>Strategy lab</h2>
      <p>
        {data?.attempts.total
          ? `${data.attempts.passed} of ${data.attempts.total} backtests passed on this chart.`
          : "No strategy has been backtested on this chart yet."}
      </p>
      <div className="tools">
        <Link href={href} navigate={navigate} className="text-link">
          Open backtests
        </Link>
        {hasChat && (
          <Button variant="ghost" onClick={() => openChat(findPrompt(symbol, interval))}>
            <Sparkles aria-hidden="true" />
            Ask for strategies
          </Button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// New backtest

type Initial = {
  symbol: string;
  interval: string;
  name?: string;
  strategy?: Strategy;
  settings?: Settings;
  bar?: PassBar;
};
const settingFields = [
  ["years", "Years of history"],
  ["held_back_pct", "Held back, % of the period"],
  ["fee_pct", "Fee per fill, %"],
  ["slippage_pct", "Slippage per fill, %"],
  ["risk_pct", "Risk per trade, %"],
] as const;
const barFields = [
  ["min_trades", "At least this many trades"],
  ["max_drawdown_pct", "Drawdown at most, %"],
  ["min_profit_factor", "Profit factor at least"],
] as const;

function NewBacktest({
  open,
  onOpenChange,
  initial,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: Initial;
  onCreated: (id: string) => void;
}) {
  const fresh = () => {
    const settings = initial.settings ?? settingsSchema.parse({}),
      bar = initial.bar ?? passBarSchema.parse({});
    return {
      name: initial.name ?? "",
      symbol: initial.symbol,
      interval: initial.interval,
      preset: initial.strategy ? "" : presets[0].id,
      rules: JSON.stringify(initial.strategy ?? presets[0].strategy, null, 2),
      numbers: Object.fromEntries(
        [...settingFields.map(([k]) => [k, String(settings[k])]),
         ...barFields.map(([k]) => [k, String(bar[k])])],
      ) as Record<string, string>,
    };
  };
  const [form, setForm] = useState(fresh);
  const [error, setError] = useState("");
  const [started, setStarted] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const lock = useRef(false);
  useEffect(() => {
    if (open) {
      setForm(fresh());
      setError("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (started === null) return;
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [started]);
  const set = (patch: Partial<ReturnType<typeof fresh>>) =>
    setForm((f) => ({ ...f, ...patch }));
  const number = (k: string) => (
    <Input
      type="number"
      step="any"
      inputMode="decimal"
      id={"bt-" + k}
      value={form.numbers[k]}
      onChange={(e) => set({ numbers: { ...form.numbers, [k]: e.target.value } })}
    />
  );
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (lock.current) return;
    let rules: unknown;
    try {
      rules = JSON.parse(form.rules);
    } catch {
      setError("The rules are not valid JSON.");
      return;
    }
    const strategy = strategySchema.safeParse(rules);
    if (!strategy.success) {
      setError("Rules: " + strategy.error.issues[0].message);
      return;
    }
    const nums = Object.fromEntries(
      Object.entries(form.numbers).map(([k, v]) => [k, Number(v)]),
    );
    const settings = settingsSchema.safeParse(nums),
      bar = passBarSchema.safeParse(nums);
    if (!settings.success || !bar.success) {
      const issue = (settings.success ? bar : settings).error!.issues[0];
      setError(`${issue.path.join(".")}: ${issue.message}`);
      return;
    }
    const cap = maxYears[form.interval as keyof typeof maxYears];
    if (settings.data.years > cap) {
      setError(`Test at most ${cap} year${cap > 1 ? "s" : ""} of ${form.interval} candles.`);
      return;
    }
    lock.current = true;
    setError("");
    setStarted(Date.now());
    setElapsed(0);
    try {
      const r = await request<Summary>("/api/backtests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: form.symbol.trim().toUpperCase(),
          interval: form.interval,
          name: form.name.trim() || presets.find((p) => p.id === form.preset)?.label || "Backtest",
          strategy: strategy.data,
          settings: settings.data,
          bar: bar.data,
        }),
      });
      onOpenChange(false);
      onCreated(r.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The backtest did not run.");
    } finally {
      lock.current = false;
      setStarted(null);
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => started === null && onOpenChange(o)}>
      <DialogContent className="max-w-2xl">
        <DialogBody>
          <form onSubmit={submit} className="new-backtest">
            <DialogHeader>
              <DialogTitle>New backtest</DialogTitle>
              <DialogDescription>
                Runs on closed candles from Twelve Data. The first test of a
                chart loads its history; later ones reuse it.
              </DialogDescription>
            </DialogHeader>
            <div className="field-row">
              <label className="field">
                <span>Symbol</span>
                <Input
                  value={form.symbol}
                  maxLength={48}
                  required
                  onChange={(e) => set({ symbol: e.target.value })}
                />
              </label>
              <div className="field">
                <span id="bt-interval">Timeframe</span>
                <div className="segments" aria-labelledby="bt-interval">
                  {intervals.map((i) => (
                    <Button
                      type="button"
                      key={i}
                      variant="ghost"
                      aria-pressed={form.interval === i}
                      onClick={() => set({ interval: i })}
                    >
                      {intervalLabels[i]}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
            <label className="field">
              <span>Name</span>
              <Input
                value={form.name}
                maxLength={80}
                placeholder={presets.find((p) => p.id === form.preset)?.label ?? "Backtest"}
                onChange={(e) => set({ name: e.target.value })}
              />
            </label>
            <fieldset className="field">
              <legend>Rules</legend>
              <div className="choices">
                {presets.map((p) => (
                  <button
                    type="button"
                    key={p.id}
                    className="choice"
                    aria-pressed={form.preset === p.id}
                    onClick={() =>
                      set({ preset: p.id, rules: JSON.stringify(p.strategy, null, 2) })
                    }
                  >
                    <b>{p.label}</b>
                    <small>
                      {(p.strategy.long ?? []).map(conditionText).join(", ")}
                    </small>
                  </button>
                ))}
              </div>
              <details className="rules-json">
                <summary>Edit the rules as JSON</summary>
                <textarea
                  aria-label="Rules as JSON"
                  spellCheck={false}
                  value={form.rules}
                  onChange={(e) => set({ rules: e.target.value, preset: "" })}
                />
              </details>
            </fieldset>
            <fieldset className="field">
              <legend>Test</legend>
              <div className="numbers">
                {settingFields.map(([k, label]) => (
                  <label key={k} htmlFor={"bt-" + k}>
                    <span>{label}</span>
                    {number(k)}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset className="field">
              <legend>Pass bar</legend>
              <div className="numbers">
                {barFields.map(([k, label]) => (
                  <label key={k} htmlFor={"bt-" + k}>
                    <span>{label}</span>
                    {number(k)}
                  </label>
                ))}
              </div>
            </fieldset>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="ghost" disabled={started !== null}>
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" variant="default" disabled={started !== null}>
                {started === null ? "Run backtest" : `Running · ${elapsed}s`}
              </Button>
            </DialogFooter>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
