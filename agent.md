# OpenCharts

Use the app to fetch candles and manage the signed-in person’s drawings. Ask the person for the symbol, timeframe and any ambiguous anchors. Never invent prices or timestamps.

1. Choose a symbol and one supported interval. Read the candles and use their UTC timestamps and prices to identify the requested anchors.
2. Read the chart’s saved drawings. Follow the pages when looking for an existing mark. A drawing belongs to this person, symbol and interval.
3. Save a price level with one anchor or a trend line with two anchors on different candles. To remove a mark, identify the individual drawing by its ID.
4. Return the chart link with its symbol and interval. When reporting prices, give the time of the bar used.

Discover request shapes at /api/openapi.json. Market access depends on the workspace’s Twelve Data connection. During installation, apply the chosen default symbol in the client.

Open /?symbol=AAPL&interval=1day for a screenshot of a daily chart. GET /api/candles uses the connection’s market-data allowance. Reuse its returned bars while placing marks. A 429 means wait before retrying. A 422 means check symbol and market access. GET and POST /api/drawings use only the app database.
