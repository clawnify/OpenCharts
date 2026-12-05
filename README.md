<picture>
  <source media="(prefers-color-scheme: dark)" srcset="readme-banner-dark.png">
  <img src="readme-banner.png" alt="OpenCharts candlestick chart with saved price levels and a trend line">
</picture>

# OpenCharts

Open a candlestick chart, mark a price level or trend, and return to it later. Each person keeps their drawings by symbol and timeframe. OpenCharts places no count limit on drawings.

[![Deploy with Clawnify](https://app.clawnify.com/deploy-button.svg)](https://app.clawnify.com/deploy?repo=clawnify/OpenCharts)

## Run locally

Use Node.js 22.12 or later. Run `npm ci`, then `npm run dev`, and open the local Vite address. The local app opens AAPL using Twelve Data’s public demo account. Demo symbol and interval availability is determined by Twelve Data. Saved drawings live in local SQLite. The development command enables a single local demo user and is intended for loopback use.

## Use the chart

Enter a provider symbol such as AAPL, select an interval, and choose **Open chart**. Pan by dragging and zoom by scrolling or pinching. A price level takes one click. A trend line takes two clicks on different candles. Switch to **Pan & zoom** to finish marking. Drawings save after each completed mark. Bookmark the chart URL to return to the same symbol and timeframe.

## Install on Clawnify

The manifest declares a Twelve Data connection. Connect your account in workspace integrations for the markets and intervals your subscription covers. Market data is requested when a chart opens. The footer shows the timestamp of the most recent bar. The app stores drawings in its database and restricts them to the signed-in person.

## Technology and license

React, Hono, SQLite and [TradingView Lightweight Charts™](https://www.tradingview.com/lightweight-charts/). OpenCharts is MIT licensed. Lightweight Charts is licensed under Apache-2.0 and includes TradingView attribution. Market data comes from [Twelve Data](https://twelvedata.com/).
