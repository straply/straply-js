# straply

TypeScript/JavaScript client for the [Straply](https://straply.com) API: daily-fresh data on
140M+ U.S. homes (50 states + DC). Listings, sale and price history, rents, value and rent
estimates, ZIP-level market stats and a daily change feed. Zero dependencies; Node 18+, Deno, Bun,
edge runtimes.

```bash
npm install straply
```

## Quickstart

1. Get an API key at [straply.com/dashboard](https://straply.com/dashboard)
   (start a 7-day trial at [straply.com/pricing](https://straply.com/pricing)).
2. `export STRAPLY_API_KEY=...`
3. Call the API:

```ts
import { Straply } from "straply";

const client = new Straply(); // reads STRAPLY_API_KEY

// Homes for sale in a ZIP, cheapest first
const page = await client.properties.search({
  zipCode: "78704", status: "forSale", minBeds: 3, sort: "listPrice", order: "asc", limit: 10,
});
for (const home of page.data) console.log(home.id, home.address.streetAddress, home.listPrice);

// One home, full record (price history, estimate, rent, tax, ...)
const home = await client.properties.get(page.data[0].id);

// Find a home by address (throws NotFoundError if there is no match)
const match = await client.properties.lookup({ streetAddress: "2520 Bluebonnet Ln #52", zipCode: "78704" });

// Market stats for a ZIP
const market = await client.markets.get("78704");

// What changed yesterday in a ZIP (new listings, price cuts, sales, ...)
const changes = await client.changes.list({ zip: "78704", days: 1 });
```

## Searching

`properties.search()` needs a location: `zipCode`, `city` + `state`, or `latitude` + `longitude` +
`radius` (miles). Market searches (`status` = `forSale`, `pending`, `contingent`, `comingSoon`,
`forRent`, `recentlySold`) also accept `state` on its own. Results look like
`{ meta: { total, limit, offset, hasMore }, data: [...] }`. To walk every page:

```ts
for await (const home of client.properties.searchAll({ city: "Boise", state: "ID", status: "forSale" }, { maxResults: 500 })) {
  // ...
}
```

## Errors

`APIError` (with `status`, `code`, `message`), and its subclasses `AuthenticationError`,
`NotFoundError` and `RateLimitError`. 429 and 5xx responses are retried twice with backoff
(`maxRetries` to change).

## Links

- API docs: https://straply.com/docs/getting-started/
- OpenAPI spec: https://straply.com/openapi.json
- MCP server for AI agents: `https://mcp.straply.com/mcp` ([setup](https://straply.com/mcp))
- Python client: `pip install straply`
- Support: hello@straply.com

MIT licensed.
