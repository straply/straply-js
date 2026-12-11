import { test } from "node:test";
import assert from "node:assert/strict";
import { Straply, NotFoundError, AuthenticationError, APIError } from "../dist/index.js";

const skip = !process.env.STRAPLY_API_KEY && "needs STRAPLY_API_KEY";

test("search, get, lookup, market, changes", { skip }, async () => {
  const c = new Straply();
  const page = await c.properties.search({ zipCode: "78704", status: "forSale", limit: 2 });
  assert.ok(page.meta.total > 0 && page.data.length);
  const home = await c.properties.get(page.data[0].id);
  assert.equal(home.id, page.data[0].id);
  const found = await c.properties.lookup({ streetAddress: home.address.streetAddress, zipCode: home.address.zipCode });
  assert.ok(found.id);
  assert.equal((await c.markets.get("78704")).zip, "78704");
  assert.ok("changes" in (await c.changes.list({ zip: "78704", days: 1, limit: 1 })));
  let n = 0; for await (const _ of c.properties.searchAll({ zipCode: "78704", status: "forSale" }, { pageSize: 50, maxResults: 120 })) n++;
  assert.equal(n, 120);
});

test("errors", { skip }, async () => {
  const c = new Straply();
  await assert.rejects(c.properties.get("stp_doesnotexist"), NotFoundError);
  await assert.rejects(c.properties.search({ status: "offMarket" }), (e) => e instanceof APIError && e.code === "geographic_filter_required");
  await assert.rejects(new Straply({ apiKey: "bad" }).markets.get("78704"), AuthenticationError);
});
