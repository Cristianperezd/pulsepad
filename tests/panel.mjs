import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || "msedge",
});
try {
  const page = await browser.newPage({
    viewport: { width: 864, height: 396 },
    hasTouch: true,
  });
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("websocket", (socket) =>
    socket.on("framereceived", ({ payload }) => {
      const { metrics } = JSON.parse(payload.toString());
      if (metrics) console.log(metrics);
    }),
  );
  await page.goto("http://127.0.0.1:8787/pair");
  const link = await page.locator("a").getAttribute("href");
  await page.goto((process.env.PANEL_URL || "http://127.0.0.1:8787") + link);
  await page.reload();
  await page.waitForSelector("#state.live", { timeout: 8000 });
  await page.waitForFunction(() =>
    document.querySelector(".value").textContent.includes("%"),
  );
  await page.locator("#full").tap();
  await page.waitForFunction(() => document.fullscreenElement !== null);
  await page.locator("#full").tap();
  for (const [width, height] of [
    [864, 396],
    [396, 864],
    [360, 640],
    [740, 320],
    [320, 568],
  ]) {
    await page.setViewportSize({ width, height });
    const dims = await page.evaluate(() => [
      document.documentElement.scrollWidth,
      document.documentElement.scrollHeight,
    ]);
    console.log(width, height, dims);
    assert.equal(dims[0], width);
    assert.equal(dims[1], height);
  }
  await page.setViewportSize({ width: 864, height: 396 });
  if (process.env.CAPTURE) {
    for (let i = 0; i < 32; i++) {
      await page.waitForTimeout(1000);
      await page.screenshot({ path: "test-results/frame" + i + ".png" });
    }
    await page.screenshot({ path: "docs/landscape.png" });
    await page.setViewportSize({ width: 396, height: 864 });
    await page.screenshot({ path: "docs/portrait.png" });
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
