import { test } from "node:test";
import assert from "node:assert/strict";
import { Straply, NotFoundError, RateLimitError } from "../dist/index.js";

const mock = (fn) => new Straply({ apiKey: "k", maxRetries: 1, fetch: async (url, init) => fn(url, init) });

test("auth header and unwrap", async () => {
  const c = mock((url, init) => {
    assert.equal(init.headers.Authorization, "Bearer k");
    return new Response(JSON.stringify({ data: { id: "stp_x" } }), { status: 200 });
  });
  assert.deepEqual(await c.properties.get("stp_x"), { id: "stp_x" });
});

test("404 maps to NotFoundError", async () => {
  const c = mock(() => new Response(JSON.stringify({ error: { code: "not_found", message: "nope" } }), { status: 404 }));
  await assert.rejects(c.markets.get("00000"), (e) => e instanceof NotFoundError && e.code === "not_found");
});

test("429 retries then throws", async () => {
  let n = 0;
  const c = mock(() => { n++; return new Response(JSON.stringify({ error: { code: "rate_limited", message: "slow" } }), { status: 429, headers: { "retry-after": "0" } }); });
  await assert.rejects(c.markets.get("78704"), (e) => e instanceof RateLimitError);
  assert.equal(n, 2);
});
