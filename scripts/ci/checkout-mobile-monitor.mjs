import { chromium, webkit, devices } from "playwright";
const base = process.env.BASE_URL || "https://www.peptide-south-africa.com";

async function errorIsOnScreen(page) {
  await page
    .waitForFunction(
      () => {
        const retry = [...document.querySelectorAll('[role="alert"] button')].at(-1);
        const box = retry?.getBoundingClientRect();
        return box && box.top >= 0 && box.bottom <= innerHeight - 90;
      },
      undefined,
      { timeout: 5000 },
    )
    .catch(() => {
      throw Error("Checkout error and retry button are off screen");
    });
}

// First-time visitors see the cookie banner and WhatsApp button; neither may
// cover the fixed purchase bar.
async function purchaseBarsAreClear(page) {
  for (const path of ["/product/ghk-cu-50mg", "/build-your-stack", "/cart"]) {
    await page.goto(base + path, { waitUntil: "domcontentloaded" });
    await page.getByRole("dialog", { name: "Cookie preferences" }).waitFor();
    if (path === "/cart")
      await page.getByRole("region", { name: "Cart total and checkout" }).waitFor();
    const result = await page.evaluate(() => {
      const bar = [...document.querySelectorAll(".fixed.bottom-0")].find(
        (element) => element.getBoundingClientRect().height,
      );
      if (!bar) return "no purchase bar";
      const { top } = bar.getBoundingClientRect();
      for (let x = 4; x < innerWidth; x += 12)
        for (let y = top + 4; y < innerHeight - 2; y += 8)
          if (!bar.contains(document.elementFromPoint(x, y))) return "covered";
      return "clear";
    });
    if (result !== "clear") throw Error(`Purchase bar on ${path}: ${result}`);
  }
}

for (const [engine, name, width] of [
  [chromium, "mobile Chromium", 390],
  [webkit, "mobile Safari", 390],
  [webkit, "small mobile Safari", 320],
]) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage({
      ...devices["iPhone 13"],
      viewport: { width, height: 844 },
    });
    const catalogue = await (
      await page.request.get(
        (process.env.CATALOGUE_BASE_URL || base) + "/api/store-catalogue",
      )
    ).json();
    const product = catalogue.products.find((item) =>
      item.packs.some((pack) => pack.quantity === 1),
    );
    let submitted = false;
    let attempts = 0;
    const ids = [];
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (["GET", "HEAD", "OPTIONS"].includes(req.method()))
        return route.continue();
      if (new URL(req.url()).pathname === "/api/eft-create-order") {
        const body = req.postDataJSON();
        if (!body.delivery.phone || !body.delivery.suburb)
          throw Error("Contact details missing");
        submitted = true;
        ids.push(body.requestId);
        attempts++;
        // Each submit retries once by itself, so two submits use four attempts.
        if (attempts <= 4)
          return route.fulfill({
            status: 503,
            json: { error: "Monitor fixture checkout failure" },
          });
        return route.fulfill({
          json: {
            order_id: "fixture-only",
            amount: 1527,
            payment_reference: "PSA-TEST12",
            bank: {
              account_name: "TEST DO NOT PAY",
              bank: "TEST",
              account_number: "0000000000",
              branch_code: "000000",
            },
          },
        });
      }
      return route.abort();
    });
    await page.addInitScript(({ slug }) => {
      localStorage.setItem(
        "psa.cart.v1",
        JSON.stringify([
          {
            product: { slug },
            variantLabel: "Single Vial",
            lineId: "fixture",
            quantity: 1,
            unitPrice: 1,
          },
        ]),
      );
    }, product);
    await purchaseBarsAreClear(page);
    await page.goto(base + "/checkout", { waitUntil: "domcontentloaded" });
    const decline = page.getByRole("button", {
      name: "Decline cookies",
      exact: true,
    });
    if (await decline.isVisible()) await decline.click();
    const labels = {
      "Email address": "probe@example.invalid",
      "Cellphone number": "0821234567",
      "First name": "Fixture",
      "Last name": "Test",
      "Street address": "1 Test Street",
      "Suburb or locality": "Woodstock",
      City: "Cape Town",
      "Postal code": "8001",
    };
    for (const [label, value] of Object.entries(labels))
      await page.getByLabel(label, { exact: true }).fill(value);
    await page
      .getByLabel("Province", { exact: true })
      .selectOption("Western Cape");
    await page.locator('main input[type="checkbox"]').first().check();
    await page.getByRole("button", { name: /^Place order ·/i }).click();
    await page
      .getByText("Monitor fixture checkout failure", { exact: true })
      .first()
      .waitFor();
    if (
      (await page
        .getByLabel("Cellphone number", { exact: true })
        .inputValue()) !== "0821234567"
    )
      throw Error("Contact details lost on failure");
    if (attempts !== 2) throw Error("Automatic retry did not run");
    await errorIsOnScreen(page);
    const help = page.getByRole("link", { name: "Order on WhatsApp" });
    if (!(await help.getAttribute("href"))?.startsWith("https://wa.me/"))
      throw Error("WhatsApp help missing on failure");
    await page
      .getByRole("button", { name: "Try checkout again", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Try checkout again", exact: true })
      .waitFor();
    if (attempts !== 4) throw Error("Inline retry did not submit");
    await errorIsOnScreen(page);
    await page.reload({ waitUntil: "domcontentloaded" });
    if (
      (await page.getByLabel("Email address", { exact: true }).inputValue()) !==
      "probe@example.invalid"
    )
      throw Error("Contact details lost on reload");
    await page.locator('main input[type="checkbox"]').first().check();
    await page.getByRole("button", { name: /^Place order ·/i }).click();
    await page
      .getByRole("heading", { name: "Pay by EFT", exact: true })
      .waitFor();
    if (ids.length !== 5 || !ids.every((id) => id === ids[0]))
      throw Error("Checkout retry changed request id");
    if (
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      )
    )
      throw Error("Horizontal mobile overflow");
    if (!submitted) throw Error("No checkout request");
    console.log(
      name +
        ": failure, saved details, reload and idempotent retry reached EFT with fixture response. No production order created.",
    );
  } finally {
    await browser.close();
  }
}
