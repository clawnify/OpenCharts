<picture>
  <source media="(prefers-color-scheme: dark)" srcset="readme-banner-dark.png">
  <img src="readme-banner.png" alt="OpenCharts candlestick chart with saved price levels and a trend line">
</picture>

# OpenCharts

Open a candlestick chart, mark a price level or trend, and test a trading strategy on years of candles before you trust it. Each person keeps their drawings by symbol and timeframe. OpenCharts places no count limit on drawings.

[![Deploy with Clawnify](https://app.clawnify.com/deploy-button.svg)](https://app.clawnify.com/deploy?repo=clawnify/OpenCharts)

## Run locally

Use Node.js 22.12 or later. Run `npm ci`, then `npm run dev`, and open the local Vite address. The local app opens AAPL using Twelve Data’s public demo account. Demo symbol and interval availability is determined by Twelve Data. Drawings and backtests live in local SQLite. `npm test` runs the backtest engine's tests. The development command enables a single local demo user and is intended for loopback use.

## Use the chart

Enter a provider symbol such as AAPL, select an interval, and choose **Open chart**. Pan by dragging and zoom by scrolling or pinching. A price level takes one click. A trend line takes two clicks on different candles. Switch to **Pan & zoom** to finish marking. Drawings save after each completed mark. Bookmark the chart URL to return to the same symbol and timeframe.

## Test a strategy

**Backtests** runs a rule-based strategy over 2 years of closed candles by default. Rules are read when a candle closes and orders fill at the next open, with a fee and slippage on every fill. When one candle reaches both the stop and the target, the stop counts. The last 25% of the period is held back. A strategy passes when the earlier part meets the bar (at least 100 trades, drawdown at most 20% and profit factor at least 1.1, all editable) and the held-back months also meet its drawdown and profit factor.

Every attempt stays in the list with a count of how many passed, so a pass found on the thirtieth try shows as one. Rules combine price, moving averages, RSI, MACD, ATR, ADX and the directional indicators, Bollinger Bands, Stochastic, and recent highs and lows, with an ATR or percentage stop and a fixed reward-to-risk target. Pick a starting set in **New backtest** and edit it as JSON, or ask the workspace agent to search variations for you.

A strategy that passes can start a **forward test**. Its rules are frozen and scored only on candles that close afterwards. OpenCharts never places orders.

Candle history is loaded once per symbol and timeframe and then reused, so the first backtest on a chart uses more of the Twelve Data allowance than later ones.

## Install on Clawnify

The manifest declares a Twelve Data connection. Connect your account in workspace integrations for the markets and intervals your subscription covers. Market data is requested when a chart opens. The footer shows the timestamp of the most recent bar. The app stores drawings, backtests and forward tests in its database and restricts them to the signed-in person.

## Technology and license

React, Hono, SQLite and [TradingView Lightweight Charts™](https://www.tradingview.com/lightweight-charts/). OpenCharts is MIT licensed. Lightweight Charts is licensed under Apache-2.0 and includes TradingView attribution. Market data comes from [Twelve Data](https://twelvedata.com/).

<!-- clawnify:access:start -->
## Sign-in and access

On [Clawnify](https://clawnify.com), sign-in, access and roles are run by the platform, not written into this app: they are the code where one mistake exposes your data.

- **One sign-in for every app.** Your team signs in to Clawnify once. This app has no login page, password reset or user table of its own.
- **Private by default.** Only your workspace's members and agents can open it. Every other request is refused before it reaches the app's code. Owners can require two-factor sign-in.
- **People and roles.** Each request carries the verified person (`user(c)` from `@clawnify/app`), and `members(env)` (0.4.20 and later) lists the workspace with names, photos and roles. `hasRole(c, "admin")` keeps an action to admins on Team plans and above.
- **Public only where declared.** As shipped, every path is private. To open one to anyone, such as a form or a webhook, list it under `api.public_routes` in `clawnify.json`.

Running this app outside Clawnify? There is no sign-in in the code, so put your own in front of it. [How access works](https://docs.clawnify.com/concepts/apps/#who-can-open-your-app)
<!-- clawnify:access:end -->
