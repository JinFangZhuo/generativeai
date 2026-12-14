import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
const track = JSON.parse(readFileSync(resolve(import.meta.dirname, "../demo/cues.json")));
assert.ok(track.cues[0].caption.includes("ForgePilot"));
assert.match(track.cues[1].caption, /Jieming Chen\s+and Fangzhuo Jin/);
const seekTo = Math.floor(track.duration) - 5;
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("http://127.0.0.1:5198/index.html");
  page.setDefaultTimeout(5000);
  await page.locator("#matrix").waitFor();
  assert.equal(await page.locator("#matrix i").count(), 25);
  await page.click('[data-n="6"]');
  assert.match(await page.innerText("#old"), /TypeError/);
  await page.click('[data-mode="after"]');
  assert.equal(await page.innerText("#current"), "0");
  await page.click('[data-tab="patch"]');
  assert.match(await page.innerText("#panel"), /return cancel\(ret\)/);
  await page.click('[data-tab="tests"]');
  assert.equal(await page.locator("#tests tbody tr").count(), 111);
  await page.fill("#search", "determinant");
  assert.equal(await page.locator("#tests tbody tr").count(), 1);
  for (const [width, height] of [
    [390, 844],
    [768, 1024],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    for (const key of ["matrix", "patch", "tests"]) {
      await page.click('[data-tab="' + key + '"]');
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        key + " " + width,
      );
      assert.doesNotMatch(await page.innerText("body"), /[\u4e00-\u9fff]/);
      if (width <= 960 && key !== "tests") {
        assert.ok(
          await page.locator(".cols").evaluate((cols) => {
            const [first, second] = Array.from(cols.children, (e) => e.getBoundingClientRect());
            return second.top >= first.bottom && first.width > 0.9 * cols.clientWidth;
          }),
          "Mobile panels must stack without overlapping",
        );
      }
    }
  }
  for (const route of ["fix", "new", "runs", "traces"]) {
    await page.goto("http://127.0.0.1:5198/console#/" + route);
    await page.locator("#view h1").waitFor();
    console.log(route, await page.innerText("#view h1"));
  }
  for (const url of [
    "http://127.0.0.1:5198/",
    pathToFileURL(resolve(import.meta.dirname, "public/index.html")).href,
  ]) {
    await page.goto(url);
    await page.click("#play");
    await page.waitForFunction(() => document.querySelector("video").currentTime > 0.1);
    const info = await page.locator("video").evaluate((v, t) => {
      v.currentTime = t;
      return [v.videoWidth, v.videoHeight, v.duration];
    }, seekTo);
    assert.deepEqual(info.slice(0, 2), [1920, 1080]);
    assert.ok(Math.abs(info[2] - track.duration) < 0.1);
    await page.waitForFunction((t) => document.querySelector("video").currentTime > t + 0.1, seekTo);
    await page.click('#close, [data-do="close"]');
    console.log("Playback and seeking passed", new URL(url).protocol);
  }
  for (const url of [
    "http://127.0.0.1:5198/lab.html",
    pathToFileURL(resolve(import.meta.dirname, "public/lab.html")).href,
  ]) {
    await page.goto(url);
    await page.click('[data-amount="250"]');
    assert.equal(await page.innerText("#cost strong"), "$15.00");
    await page.click("[data-control]");
    assert.equal(await page.locator("tbody .bad").count(), 4);
    await page.click('nav [data-view="compare"]');
    await page.click('[data-inspect="1"]');
    await page.click('[data-filter="all"]');
    assert.equal(await page.locator("tbody tr").count(), 8);
    assert.equal(await page.locator("tbody .bad").count(), 2);
    await page.click("summary");
    assert.match(await page.innerText("details pre"), /return round\(total \*/);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const name of ["review", "tests", "compare", "sim"]) {
      await page.click('nav [data-view="' + name + '"]');
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        "Mobile lab " + name,
      );
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    console.log("Lab verification passed", new URL(url).protocol);
  }
  assert.deepEqual(errors, []);
  console.log("UI tests passed");
} finally {
  await browser.close();
}
