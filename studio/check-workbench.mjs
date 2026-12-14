import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import assert from "node:assert/strict";
process.chdir(import.meta.dirname);
const local = (path) => pathToFileURL(resolve(path)).href;
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage();
page.setDefaultTimeout(5000);
const errors = [];
page.on("pageerror", (e) => {
  console.log(e);
  errors.push(String(e));
});
async function fits() {
  const widths = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  assert.ok(widths[0] <= widths[1], page.url() + " " + widths);
}
const sample = (code) => ({ name: "total.py", mimeType: "text/plain", buffer: Buffer.from(code) });
try {
  for (const url of [local("public/workbench.html"), "http://127.0.0.1:5198/"]) {
    await page.goto(url);
    for (const width of [390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      for (const tab of [
        "queue",
        "FP-100",
        "FP-100/code",
        "FP-100/notes",
        "FP-100/run",
        "FP-100/changes",
        "FP-100/tests",
        "FP-100/draft",
      ]) {
        await page.goto(url + "#" + tab);
        await page.waitForSelector(
          tab === "queue" ? "#inbox" : '.tabs .selected[href$="/' + (tab.split("/")[1] || "issue") + '"]',
        );
        await fits();
      }
    }
    await page.click('nav a[href="#queue"]');
    await page.click("[data-do=new]");
    await page.selectOption("#kind", "local");
    await page.setInputFiles("#sourceFiles", sample("def total():\n    return 1"));
    await page.fill("#title", "Recheck total");
    await page.fill("#desc", "Check the updated calculation");
    await page.click("[type=submit]");
    await page.click("[data-do=code]");
    await page.fill("#lookup", "return");
    await page.click('[data-line="2"]');
    await page.click('[data-pin="2"]');
    await page.click('a[href$="/notes"]');
    await page.fill("#note", "Review the fixed return value");
    await page.reload();
    assert.equal(await page.inputValue("#note"), "Review the fixed return value");
    await page.click('a[href$="/issue"]');
    await page.setInputFiles("#replace", sample("def total():\n    return 2"));
    await page.click("button.warn");
    assert.match(await page.innerText(".pin .add"), /return 2/);
    await page.click("[data-refresh]");
    assert.equal(await page.locator("[data-refresh]").count(), 0);
    await page.click("[data-do=complete]");
    assert.equal(await page.innerText(".pill"), "Reviewed");
    await page.click('a[href$="/issue"]');
    page.once("dialog", (d) => d.accept());
    await page.click("[data-do=delete]");
    await page.waitForSelector("#inbox");
    assert.equal(await page.locator("#inbox a").count(), 4);
    {
      await page.click("[data-do=new]");
      await page.selectOption("#kind", "coupon");
      await page.click("[type=submit]");
      await page.click("[data-do=code]");
      await page.click('[data-path="pricing.py"]');
      await page.click('[data-pin="10"]');
      await page.click("[data-do=start]");
      if (url.startsWith("http:")) {
        const allow = page.locator('[data-decision="allow"]');
        await page.getByRole("button", { name: /Approve write/ }).waitFor({ timeout: 45000 });
        if (process.env.FP_SCREENSHOT) await page.screenshot({ path: process.env.FP_SCREENSHOT });
        await allow.click();
        await page.getByRole("button", { name: /Approve edit/ }).waitFor({ timeout: 20000 });
        await allow.click();
        await page.getByText("8 / 8 passed").waitFor({ timeout: 30000 });
      }
      await page.click('a[href$="/draft"]');
      await page.waitForSelector("[data-refresh]");
      assert.equal(await page.locator("#summary").count(), 0);
      await page.click("[data-refresh]");
      await page.click("[data-do=draft]");
      await page.fill("#summary", "Check the coupon");
      await page.click("[data-do=saveDraft]");
      for (const [button, extension] of [
        ["markdown", ".md"],
        ["patch", ".patch"],
      ]) {
        const download = page.waitForEvent("download");
        await page.click("[data-do=" + button + "]");
        const artifact = await download;
        assert.ok(artifact.suggestedFilename().endsWith(extension));
        assert.equal(await artifact.failure(), null);
      }
      await page.click('nav a[href="#drafts"]');
      await page.click("#inbox a");
      assert.equal(await page.inputValue("#summary"), "Check the coupon");
    }
    console.log("Review and responsive checks passed", url);
  }
  await page.evaluate(() => localStorage.setItem("forgepilot.tickets.v1", "{broken"));
  await page.goto("http://127.0.0.1:5198/");
  await page.reload();
  await page.waitForSelector("#inbox");
  assert.equal(await page.evaluate(() => localStorage.getItem("forgepilot.tickets.v1")), "{broken");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
