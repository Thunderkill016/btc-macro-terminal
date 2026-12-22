// Run after npm run build. Only assets on this loopback server can leave the
// browser. The test never sends a portfolio, a notification or a trade.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { preview } from "vite";

const t = Date.parse("2026-12-21T08:00:00Z");
const iso = new Date(t).toISOString();
const gate_state = "DEEP_DISCOUNT_UNCONFIRMED";
const snapshot = {
  schema_version: "2026-12-21.v1",
  read_only: true,
  generated_at_utc: iso,
  as_of: { spot_utc: iso, etf_date: iso, gate_utc: iso },
  spot_usd: 51000,
  applied_multiplier: 0.6,
  valuation: {
    spotPriceUsd: 51000,
    mvrv: 0.91,
    cycleScore: 88,
    applied_multiplier: 0.6,
    dcaMultiplier: 0.6,
  },
  effective_gate: {
    gate_state,
    is_hard_gate_locked: true,
    applied_multiplier: 0.6,
  },
  primary_conclusion: {
    gate_state,
    is_hard_gate_locked: true,
    action_multiplier: 0.6,
  },
  quant: {
    recommendedMultiplier: 0.6,
    dcaMultiplier: 0.6,
    applied_multiplier: 0.6,
    effectiveGate: { appliedMultiplier: 0.6 },
  },
  etf_flows: { flow7dMillionsUSD: 0 },
  freshness_registry: ["spot_usd", "etf_flows_7d"].map((metric) => ({
    metric,
    stale: false,
  })),
};
const entries = Array.from({ length: 30 }, (_, i) => {
  const timestampUtc = new Date(t - i * 86400000).toISOString();
  return {
    dateUtc: timestampUtc.slice(0, 10),
    timestampUtc,
    currentPrice: 51000 - i * 30,
  };
});

const server = await preview({
  configFile: false,
  logLevel: "error",
  preview: { host: "127.0.0.1", port: 4175, strictPort: false },
});
let browser;
try {
  const origin = "http://127.0.0.1:" + server.httpServer.address().port;
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
  });
  const context = await browser.newContext({ serviceWorkers: "block" });
  let mode = "ok";
  await context.routeWebSocket("**/*", (ws) => ws.close());
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/v1/public/snapshot") {
      if (mode === "offline") return route.abort();
      const data = structuredClone(snapshot);
      if (mode === "mismatch") data.applied_multiplier = 0.95;
      if (mode === "expired")
        data.as_of.spot_utc = new Date(t - 7200000).toISOString();
      return route.fulfill({ json: data });
    }
    if (url.pathname === "/api/forecast-ledger")
      return route.fulfill({ json: { chainVerified: true, entries } });
    return url.origin === origin && route.request().method() === "GET"
      ? route.continue()
      : route.abort();
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(7500);
  await page.clock.setFixedTime(new Date(t));
  await page.goto(origin);
  await page.locator(".spot-ticks").waitFor();
  await page.locator(".spot-sim").waitFor();
  for (const width of [1400, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 940 });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    assert(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      "Overflow at " + width,
    );
  }
  const week = page.locator(".spot-pills button").first();
  await week.click();
  assert.equal(await week.getAttribute("aria-pressed"), "true");
  const sim = page.locator(".spot-sim");
  const before = await sim.innerText();
  await page.locator(".spot-budget input").fill("75");
  assert.notEqual(await sim.innerText(), before);
  for (const selector of [".spot-budget button", ".spot-record"]) {
    await page.locator(selector).first().click();
    await page.locator("dialog[open],[role=dialog]").first().waitFor();
    await page.keyboard.press("Escape");
    await page
      .locator("dialog[open],[role=dialog]")
      .first()
      .waitFor({ state: "hidden" });
  }
  for (const test of ["mismatch", "expired", "offline", "ok"]) {
    mode = test;
    const request = page.waitForRequest((r) =>
      r.url().includes("/api/v1/public/snapshot"),
    );
    await page.locator(".spot-meta button").click();
    await (await request).response();
    await page.locator(".spot-meta button:enabled").waitFor();
    await page
      .locator(mode === "ok" ? ".spot-sim" : ".spot-notice")
      .first()
      .waitFor();
    assert.equal(await sim.count(), Number(mode === "ok"), mode);
  }
  for (const path of [
    "market",
    "onchain",
    "derivatives",
    "quant",
    "research",
    "verify",
    "portfolio",
    "settings",
  ]) {
    await page.goto(origin + "/" + path);
    await page.locator("main").waitFor();
    await page.waitForLoadState("load");
    assert.equal(new URL(page.url()).pathname, "/" + path);
  }
  assert.deepEqual(errors, []);
  console.log(
    "PASS · overview, four widths, costs, dialogs, fail-closed refresh and recovery, eight secondary route shells",
  );
} finally {
  await browser?.close();
  await server.close();
}
