# OpenCharts

Use the app to fetch candles, manage the signed-in person’s drawings and test trading strategies. Ask the person for the symbol, timeframe and any ambiguous anchors. Never invent prices, timestamps or results.

## Charts and drawings

1. Choose a symbol and one supported interval. Read the candles and use their UTC timestamps and prices to identify the requested anchors.
2. Read the chart’s saved drawings. Follow the pages when looking for an existing mark. A drawing belongs to this person, symbol and interval.
3. Save a price level with one anchor or a trend line with two anchors on different candles. To remove a mark, identify the individual drawing by its ID.
4. Return the chart link with its symbol and interval. When reporting prices, give the time of the bar used.

## Strategy lab

You write the rules; the app computes every result. Report only the numbers a response returned, with the backtest link, and never estimate a result yourself.

1. Create a backtest with POST /api/backtests. Its `strategy` takes entry conditions for `long`, `short` or both, a `stop` (an ATR multiple or a percentage) and a `reward_risk` target. The request schema at /api/openapi.json lists every indicator and its parameters. Each condition compares two series, or a series and a number, with `above`, `below`, `crosses_above` or `crosses_below`.
2. Read the `verdict`. `pass` met the bar on the tested period and held on the held-back months. `fail` missed the bar. `held_back_fail` met the bar and then failed on the held-back months; count it as a failure.
3. To search for strategies, create one backtest per variant and change the rules between attempts. Unless the person says otherwise, give each one trend indicator, two confirmations, one volatility filter, an ATR stop and a fixed reward-to-risk, tested on 2 years with a 0.1% fee and 0.1% slippage. Stop at 3 passes or 30 attempts, whichever comes first, and report the `attempts` count (passed of total) from the last response.
4. Never change a strategy because of its held-back result and test it again as if it were new. That turns the held-back months into tuning data. Every attempt stays in the list.
5. To forward test a passed backtest, POST /api/forward-tests with its ID. GET /api/forward-tests/{id} scores the frozen rules on candles that closed after it started. Tell the person to wait about three months before relying on it. The app never places orders.

Each test is limited by timeframe: 1 year of 15min candles, 5 years of 1h, 20 years of 1day or 1week.

## Costs and errors

Market access depends on the workspace’s Twelve Data connection. GET /api/candles uses the connection’s allowance. Reuse its returned bars while placing marks. The first backtest on a symbol and interval loads its history, which can take several requests; later backtests and forward-test checks reuse it and fetch only new candles. A 429 means the history is still loading or the allowance is spent: wait a minute and send the same request again, as loaded pages are kept. A 422 means check the symbol and market access, or that the rules trade on almost every candle or need more candles than were loaded. GET and POST /api/drawings use only the app database.

## Pages and installation

Open /?symbol=AAPL&interval=1day for a screenshot of a daily chart. Backtests are at /lab and /lab/{id}, forward tests at /forward and /forward/{id}.

During installation, set the chosen default symbol as `defaultSymbol` in src/shared.ts.
