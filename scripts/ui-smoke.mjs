import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";
import { baseUrl } from "./client.mjs";

const browser = await chromium.launch({
  headless: true,
  ...(process.env.BROWSER_CHANNEL
    ? { channel: process.env.BROWSER_CHANNEL }
    : {}),
});
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  async function login(email, password) {
    await page.goto(baseUrl);
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.getByRole("heading", { name: "Crawl dashboard" }).waitFor();
  }
  await login(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
  assert.ok(
    await page.getByRole("button", { name: "Start crawl" }).isVisible(),
  );
  await page.getByRole("link", { name: "Search library" }).click();
  await page
    .getByRole("heading", { name: "Find champions, items, and more" })
    .waitFor();
  await page.getByLabel("Keywords").fill("synthetic");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const documentLink = page.locator("#results .result h2 a").first();
  await documentLink.waitFor();
  await documentLink.click();
  await page.locator("#document .document-blocks").waitFor();
  await page.getByText("Raw HTML and fetch details", { exact: true }).click();
  await page.locator("#document pre").waitFor();
  await page.getByRole("link", { name: "Sources", exact: true }).click();
  await page.getByRole("heading", { name: "Add an approved source" }).waitFor();
  const popupPromise = page.waitForEvent("popup");
  await page.getByRole("link", { name: "API docs", exact: true }).click();
  const popup = await popupPromise;
  await popup.locator(".swagger-ui .info .title").waitFor();
  await popup.close();
  await page.getByRole("link", { name: "Dashboard", exact: true }).click();
  await mkdir(new URL("../artifacts/", import.meta.url), { recursive: true });
  await page.screenshot({
    path: new URL(
      "../artifacts/ui-desktop.png",
      import.meta.url,
    ).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    "Mobile page overflows",
  );
  await page.getByRole("button", { name: "Log out" }).click();
  await page.getByRole("button", { name: "Log in", exact: true }).waitFor();
  await login(process.env.VIEWER_EMAIL, process.env.VIEWER_PASSWORD);
  assert.equal(
    await page.getByRole("button", { name: "Start crawl" }).isVisible(),
    false,
  );
  await page.screenshot({
    path: new URL(
      "../artifacts/ui-mobile.png",
      import.meta.url,
    ).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
    fullPage: true,
  });
  assert.deepEqual(errors, []);
  console.log(
    "UI checks passed: login, navigation, admin/viewer controls, mobile width and JavaScript errors.",
  );
} finally {
  await browser.close();
}
