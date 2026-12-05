import {
  check,
  index,
  integer,
  real,
  sqliteTable,
  sql,
  text,
} from "@clawnify/db";

export const drawings = sqliteTable(
  "drawings",
  {
    id: text("id").primaryKey(),
    owner: text("owner").notNull(),
    symbol: text("symbol").notNull(),
    interval: text("interval").notNull(),
    kind: text("kind", { enum: ["level", "trend"] }).notNull(),
    time1: integer("time1").notNull(),
    price1: real("price1").notNull(),
    time2: integer("time2"),
    price2: real("price2"),
  },
  (table) => [
    index("drawings_chart").on(table.owner, table.symbol, table.interval),
    check("drawing_kind", sql`${table.kind} IN ('level','trend')`),
  ],
);
