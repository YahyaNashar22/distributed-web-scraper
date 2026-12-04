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
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await mkdir(new URL("../artifacts/", import.meta.url), { recursive: true });
  async function screenshot(name) {
    await page.screenshot({
      path: new URL(
        `../artifacts/ui-${name}.png`,
        import.meta.url,
      ).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
      fullPage: true,
    });
  }
  async function checkWidth() {
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      "Mobile page overflows",
    );
  }
  async function login(email, password) {
    await page.goto(baseUrl);
    await page.getByRole("button", { name: "Log in", exact: true }).waitFor();
    if (email === process.env.ADMIN_EMAIL) await screenshot("login");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Log in", exact: true }).click();
    await page.getByRole("heading", { name: /Crawl dashboard/ }).waitFor();
  }
  await login(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
  assert.ok(
    await page.getByRole("button", { name: "Start crawl" }).isVisible(),
  );
  await page
    .locator('#crawl-form select[name="mode"]')
    .selectOption("incremental");
  assert.match(
    await page.locator("#crawl-mode-hint").textContent(),
    /revisits known pages/,
  );
  await page.locator('#crawl-form select[name="mode"]').selectOption("full");
  const firstCrawl = page.locator(".crawl-card").first();
  if (await firstCrawl.count()) {
    await firstCrawl
      .getByRole("button", { name: "View details", exact: true })
      .click();
    await page.locator("#crawl-details[open]").waitFor();
    await firstCrawl
      .getByRole("link", { name: "View documents", exact: true })
      .click();
    assert.ok(
      await page.locator('#search-form select[name="siteId"]').inputValue(),
    );
  }
  await navigation.getByRole("link", { name: "Search library" }).click();
  await page.getByRole("heading", { name: /Find champions,/ }).waitFor();
  await page.locator('#search-form select[name="siteId"]').selectOption("");
  await page.getByLabel("Keywords").fill(process.env.UI_QUERY ?? "synthetic");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const documentLink = page.locator("#results .result h2 a").first();
  await documentLink.waitFor();
  await screenshot("search");
  await documentLink.click();
  await page.locator("#document .document-blocks").waitFor();
  await screenshot("document");
  await page.getByText("Raw HTML and fetch details", { exact: true }).click();
  await page.locator("#document pre").waitFor();
  await navigation.getByRole("link", { name: "Sources", exact: true }).click();
  await page.getByRole("heading", { name: "Add an approved source" }).waitFor();
  const useSource = page
    .getByRole("button", { name: "Use for crawl", exact: true })
    .first();
  if (await useSource.count()) {
    await useSource.click();
    await page.getByRole("heading", { name: /Crawl dashboard/ }).waitFor();
    assert.ok(
      await page.locator('#crawl-form select[name="siteId"]').inputValue(),
    );
    await navigation
      .getByRole("link", { name: "Sources", exact: true })
      .click();
  }
  await screenshot("sources");
  const sourceUrl = await page
    .locator("#source-list .source-url")
    .first()
    .getAttribute("href");
  const sourceForm = page.locator("#source-form");
  await sourceForm
    .getByLabel("Name", { exact: true })
    .fill("Duplicate source check");
  await sourceForm.getByLabel("Seed URL").fill(sourceUrl);
  await sourceForm.getByRole("checkbox").check();
  await sourceForm
    .getByRole("button", { name: "Add source", exact: true })
    .click();
  await page
    .locator("#notice")
    .filter({ hasText: /already has a source/ })
    .waitFor();
  await navigation
    .getByRole("link", { name: "How to use", exact: true })
    .click();
  await page.getByRole("heading", { name: /Make yourself/ }).waitFor();
  const popupPromise = page.waitForEvent("popup");
  await navigation.getByRole("link", { name: "API docs", exact: true }).click();
  const popup = await popupPromise;
  await popup.locator(".swagger-ui .info .title").waitFor();
  await popup.close();
  await navigation
    .getByRole("link", { name: "Dashboard", exact: true })
    .click();
  await screenshot("desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await checkWidth();
  for (const name of ["Sources", "Search library", "How to use"]) {
    await navigation.getByRole("link", { name, exact: true }).click();
    await checkWidth();
  }
  await navigation.getByRole("link", { name: "Sources", exact: true }).click();
  await page.getByText("Content and link selectors", { exact: true }).click();
  await checkWidth();
  await page.route("**/sites", (route) => route.fulfill({ json: [] }));
  await page.goto(`${baseUrl}/#dashboard`);
  await page.reload();
  await page.locator("#getting-started:not([hidden])").waitFor();
  assert.ok(
    await page
      .getByRole("button", { name: "Start crawl", exact: true })
      .isDisabled(),
  );
  await page.unroute("**/sites");
  await page.getByRole("button", { name: "Log out" }).click();
  await page.getByRole("button", { name: "Log in", exact: true }).waitFor();
  await login(process.env.VIEWER_EMAIL, process.env.VIEWER_PASSWORD);
  assert.equal(
    await page.getByRole("button", { name: "Start crawl" }).isVisible(),
    false,
  );
  assert.ok(await page.locator("#viewer-hint").isVisible());
  await checkWidth();
  await screenshot("mobile");
  await page.setViewportSize({ width: 320, height: 844 });
  for (const name of ["Sources", "Search library", "How to use", "Dashboard"]) {
    await navigation.getByRole("link", { name, exact: true }).click();
    await checkWidth();
  }
  assert.deepEqual(errors, []);
  console.log(
    "UI checks passed: login, navigation, admin/viewer controls, mobile width and JavaScript errors.",
  );
} finally {
  await browser.close();
}
