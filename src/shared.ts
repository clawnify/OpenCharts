import { z } from "zod";

// The market a chart opens on when the link names none. The install agent
// sets it from the deploy answer.
export const defaultSymbol = "AAPL";
export const intervals = ["15min", "1h", "1day", "1week"] as const;
export const chartKey = z.object({
  symbol: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9.:/_-]{0,47}$/),
  interval: z.enum(intervals),
});
const anchor = z.object({
  time: z.number().int().positive(),
  price: z.number().finite(),
});
export const drawing = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("level"), a: anchor }),
  z.object({ kind: z.literal("trend"), a: anchor, b: anchor }),
]);
export type Anchor = z.infer<typeof anchor>;
export type Drawing = z.infer<typeof drawing>;
export type Saved = Drawing & { id: string };
export type Market = {
  symbol: string;
  exchange: string;
  currency: string;
  interval: string;
  bars: {
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
  }[];
};
