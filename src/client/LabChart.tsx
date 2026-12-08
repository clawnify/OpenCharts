import { useEffect, useRef, useState } from "react";
import {
  createChart,
  createSeriesMarkers,
  CandlestickSeries,
  ColorType,
  LineSeries,
  type SeriesMarker,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Bar, Trade } from "../lab/spec";
import { request } from "./lib/request";

type Props = {
  symbol: string;
  interval: string;
  from: number;
  to: number;
  trades: Trade[];
  // A labelled point in time: where the held-back months start, or where a
  // forward test was frozen.
  mark?: { time: number; label: string };
  equity?: [number, number][];
};

async function loadBars(p: Props, signal: AbortSignal) {
  const bars: Bar[] = [];
  let from: number | null = p.from;
  while (from !== null) {
    const q: URLSearchParams = new URLSearchParams({
      symbol: p.symbol,
      interval: p.interval,
      from: String(from),
      to: String(p.to),
    });
    const page: { bars: Bar[]; next: number | null } = await request(
      "/api/history?" + q,
      { signal },
    );
    bars.push(...page.bars);
    from = page.next;
  }
  return bars;
}

export function LabChart(props: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [bars, setBars] = useState<Bar[] | null>(null);
  const [error, setError] = useState("");
  const { symbol, interval, from, to } = props;

  useEffect(() => {
    const controller = new AbortController();
    setBars(null);
    loadBars(props, controller.signal)
      .then((b) => !controller.signal.aborted && setBars(b))
      .catch((e) => !controller.signal.aborted && setError(e.message));
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, interval, from, to]);

  useEffect(() => {
    if (!bars?.length || !host.current) return;
    const el = host.current,
      style = getComputedStyle(el),
      color = (name: string) => style.getPropertyValue(name).trim();
    const up = color("--up"),
      down = color("--down");
    const chart = createChart(el, {
      autoSize: true,
      localization: { locale: "en-US" },
      layout: {
        background: { type: ColorType.Solid, color: color("--surface") },
        textColor: color("--muted"),
        panes: { separatorColor: color("--grid") },
      },
      grid: {
        vertLines: { color: color("--grid") },
        horzLines: { color: color("--grid") },
      },
      rightPriceScale: { borderColor: color("--grid") },
      timeScale: {
        borderColor: color("--grid"),
        timeVisible: !["1day", "1week"].includes(interval),
      },
    });
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: up,
      downColor: down,
      borderVisible: false,
      wickUpColor: up,
      wickDownColor: down,
    });
    candles.setData(bars.map((b) => ({ ...b, time: b.time as UTCTimestamp })));
    const known = new Set(bars.map((b) => b.time));
    const markers: SeriesMarker<UTCTimestamp>[] = [];
    for (const t of props.trades) {
      if (known.has(t.entry_time))
        markers.push({
          time: t.entry_time as UTCTimestamp,
          position: t.side === "long" ? "belowBar" : "aboveBar",
          shape: t.side === "long" ? "arrowUp" : "arrowDown",
          color: color("--annotation"),
          size: 0.6,
        });
      if (known.has(t.exit_time))
        markers.push({
          time: t.exit_time as UTCTimestamp,
          position: "atPriceMiddle",
          price: t.exit_price,
          shape: "circle",
          color: t.pnl > 0 ? up : down,
          size: 0.5,
        });
    }
    const mark = props.mark && bars.find((b) => b.time >= props.mark!.time);
    if (mark)
      markers.push({
        time: mark.time as UTCTimestamp,
        position: "aboveBar",
        shape: "square",
        color: color("--muted"),
        text: props.mark!.label,
      });
    markers.sort((a, b) => a.time - b.time);
    createSeriesMarkers(candles, markers);
    if (props.equity?.length) {
      const line = chart.addSeries(
        LineSeries,
        {
          color: color("--annotation"),
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: true,
          title: "Equity",
          priceFormat: { type: "price", precision: 0, minMove: 1 },
        },
        1,
      );
      line.setData(
        props.equity.map(([time, value]) => ({
          time: time as UTCTimestamp,
          value,
        })),
      );
      chart.panes()[1]?.setHeight(110);
    }
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [bars, props.trades, props.mark, props.equity, interval]);

  if (error)
    return (
      <p className="error" role="alert">
        {error}
      </p>
    );
  if (bars && !bars.length)
    return (
      <p className="lab-note">
        The candles for this period are not cached any more. Run the backtest
        again to load them.
      </p>
    );
  return bars ? (
    <div
      ref={host}
      className="plot lab-plot"
      role="img"
      aria-label={`${symbol} candles with ${props.trades.length} trades`}
    />
  ) : (
    <div className="loading lab-plot" role="status">
      <span className="sr-only">Loading candles…</span>
    </div>
  );
}
