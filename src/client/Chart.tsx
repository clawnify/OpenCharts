import { useEffect, useRef } from "react";
import {
  createChart,
  CandlestickSeries,
  ColorType,
  LineSeries,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Anchor, Market, Saved } from "../shared";

type Props = {
  market: Market;
  drawings: Saved[];
  onPoint: (point: Anchor) => void;
  draft: Anchor | null;
};
export function Chart({ market, drawings, onPoint, draft }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<{
    chart: IChartApi;
    candles: ISeriesApi<"Candlestick">;
  } | null>(null);
  const callback = useRef(onPoint);
  callback.current = onPoint;

  useEffect(() => {
    const el = host.current!;
    const style = getComputedStyle(el);
    const color = (name: string) => style.getPropertyValue(name).trim();
    const chart = createChart(el, {
      autoSize: true,
      localization: { locale: "en-US" },
      layout: {
        background: { type: ColorType.Solid, color: color("--surface") },
        textColor: color("--muted"),
      },
      grid: {
        vertLines: { color: color("--grid") },
        horzLines: { color: color("--grid") },
      },
      rightPriceScale: { borderColor: color("--grid") },
      timeScale: {
        borderColor: color("--grid"),
        timeVisible: !["1day", "1week"].includes(market.interval),
      },
    });
    const up = color("--up"),
      down = color("--down");
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: up,
      downColor: down,
      borderVisible: false,
      wickUpColor: up,
      wickDownColor: down,
    });
    const precision = Math.min(
      8,
      Math.max(
        2,
        ...market.bars
          .slice(-20)
          .map((b) => String(b.close).split(".")[1]?.length ?? 0),
      ),
    );
    candles.applyOptions({
      priceFormat: { type: "price", precision, minMove: 10 ** -precision },
    });
    candles.setData(
      market.bars.map((b) => ({ ...b, time: b.time as UTCTimestamp })),
    );
    const n = market.bars.length;
    chart
      .timeScale()
      .setVisibleLogicalRange({ from: Math.max(0, n - 85), to: n + 4 });
    chart.subscribeClick(({ time, point }) => {
      if (typeof time !== "number" || !point) return;
      const price = candles.coordinateToPrice(point.y);
      if (price !== null)
        callback.current({ time, price: Number(price.toFixed(precision)) });
    });
    api.current = { chart, candles };
    return () => {
      api.current = null;
      chart.remove();
    };
  }, [market]);

  useEffect(() => {
    if (!api.current) return;
    const { chart, candles } = api.current;
    const color = getComputedStyle(host.current!)
      .getPropertyValue("--annotation")
      .trim();
    const cleanup: (() => void)[] = [];
    for (const d of drawings) {
      if (d.kind === "level") {
        const line = candles.createPriceLine({
          price: d.a.price,
          color,
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: "",
        });
        cleanup.push(() => candles.removePriceLine(line));
      } else {
        const line = chart.addSeries(LineSeries, {
          color,
          lineWidth: 2,
          lastValueVisible: false,
          priceLineVisible: false,
          crosshairMarkerVisible: false,
        });
        line.setData(
          [d.a, d.b]
            .sort((a, b) => a.time - b.time)
            .map((a) => ({ time: a.time as UTCTimestamp, value: a.price })),
        );
        cleanup.push(() => chart.removeSeries(line));
      }
    }
    if (draft) {
      const guide = candles.createPriceLine({
        price: draft.price,
        color,
        lineStyle: 1,
        lineWidth: 1,
        title: "Start",
      });
      cleanup.push(() => candles.removePriceLine(guide));
    }
    return () => {
      if (api.current?.chart === chart) cleanup.forEach((remove) => remove());
    };
  }, [market, drawings, draft]);
  return (
    <div
      ref={host}
      className="plot"
      role="img"
      aria-label={market.symbol + " candlestick chart"}
    />
  );
}
