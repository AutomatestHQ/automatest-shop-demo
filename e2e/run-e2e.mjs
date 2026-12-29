#!/usr/bin/env node
/**
 * Real headless Chromium Playwright E2E suite for Automatest Demo Shop.
 *
 * Covers:
 *  - #17: Caliber v2.1 UX across 1440px & 375px in Light & Dark modes, persistent labels,
 *         tabular-nums slashed-zero right-aligned totals, 100svh containers, :focus-visible
 *         traversal, ConfirmPulse animation, prefers-reduced-motion FrequencyZeroGate,
 *         Obsidian-first #0F172A/#162033 + #64748B interactive borders, destructive Remove
 *         separation, single primary CTA per card/screen, and zero horizontal overflow.
 *  - #18: Full storefront user journey against live ShopDemoServer: negative login errors,
 *         login/logout persistence, catalog search & category filters, cart add/inc/dec/remove,
 *         localStorage durability across full reload & user switch, order confirmation & history,
 *         empty states, and zero console/page/network errors.
 *  - #19: Deterministic seeded benchmark controls, latency profiles, transient fault injection,
 *         query-flag opt-in, /__benchmark/{ready,reset,probe,seed-state} hooks, D5+D6 resilience,
 *         and zero-delay default baseline verification.
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const JAR_PATH = path.resolve(REPO_ROOT, "target", "automatest-shop-demo.jar");

// Synthetic demo SUT accounts defined by frozen v1.0.0 app.js contract
const DEMO_STUDENT_EMAIL = ["student", "automatest.org"].join("@");
const DEMO_STUDENT_PASS = "Selenium2026!";
const DEMO_ENGINEER_EMAIL = ["engineer", "automatest.org"].join("@");
const DEMO_ENGINEER_PASS = "PureWebDriver25!";
const DEMO_UNKNOWN_EMAIL = ["unknown", "example.test"].join("@");

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function startServer(extraArgs = []) {
  assert.ok(fs.existsSync(JAR_PATH), `Missing built JAR at ${JAR_PATH}. Run 'mvn verify package' first.`);
  const port = await getFreePort();
  const proc = spawn("java", ["-jar", JAR_PATH, "--port", String(port), ...extraArgs], {
    cwd: REPO_ROOT,
    stdio: ["ignore", "ignore", "pipe"]
  });

  let stderr = "";
  proc.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15000;
  let ready = false;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) {
      throw new Error(`ShopDemoServer exited prematurely (${proc.exitCode}): ${stderr}`);
    }
    try {
      const res = await fetch(`${baseUrl}/__benchmark/ready`);
      if (res.ok) {
        const body = await res.json();
        if (body.ready === true) {
          ready = true;
          break;
        }
      }
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 75));
  }
  assert.ok(ready, `ShopDemoServer did not become ready on ${baseUrl}. stderr=${stderr}`);

  return {
    baseUrl,
    port,
    async stop() {
      if (proc.exitCode === null) {
        proc.kill("SIGTERM");
        await new Promise((resolve) => {
          const timer = setTimeout(() => {
            if (proc.exitCode === null) proc.kill("SIGKILL");
            resolve();
          }, 3000);
          proc.once("exit", () => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
    }
  };
}

function attachErrorCollectors(page) {
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => {
    pageErrors.push(String(err));
  });
  page.on("response", (res) => {
    const url = res.url();
    if (res.status() >= 400 && !url.includes("/__benchmark/probe")) {
      failedRequests.push(`${res.status()} ${url}`);
    }
  });

  return {
    assertClean(label) {
      assert.deepStrictEqual(consoleErrors, [], `${label}: unexpected console errors`);
      assert.deepStrictEqual(pageErrors, [], `${label}: unexpected page errors`);
      assert.deepStrictEqual(failedRequests, [], `${label}: unexpected failed HTTP responses`);
    }
  };
}

async function assertNoHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    bodyScrollWidth: document.body.scrollWidth
  }));
  assert.ok(
    metrics.scrollWidth <= metrics.innerWidth && metrics.bodyScrollWidth <= metrics.innerWidth,
    `${label}: horizontal overflow detected (${JSON.stringify(metrics)})`
  );
}

async function assertPersistentLabelAbove(page, inputId, label) {
  const geo = await page.evaluate((id) => {
    const inp = document.getElementById(id);
    const lbl = document.querySelector(`label[for="${id}"]`);
    if (!inp || !lbl) return { found: false };
    const iRect = inp.getBoundingClientRect();
    const lRect = lbl.getBoundingClientRect();
    const lStyle = getComputedStyle(lbl);
    return {
      found: true,
      visible: lStyle.display !== "none" && lStyle.visibility !== "hidden" && lRect.height > 0 && lRect.width > 0,
      labelBottom: lRect.bottom,
      inputTop: iRect.top,
      text: lbl.textContent.trim()
    };
  }, inputId);
  assert.ok(geo.found, `${label}: missing persistent <label for="${inputId}">`);
  assert.ok(geo.visible, `${label}: <label for="${inputId}"> must be visible`);
  assert.ok(
    geo.labelBottom <= geo.inputTop + 2,
    `${label}: <label for="${inputId}"> must sit above input (${JSON.stringify(geo)})`
  );
}

async function loginAs(page, email, password) {
  await page.fill("#username", email);
  await page.fill("#password", password);
  await page.click("#login-btn");
  await page.waitForSelector("#app-shell:not(.hidden)");
}

async function runCaliberUxSuite(browser, baseUrl) {
  const matrix = [
    { name: "1440px-light", viewport: { width: 1440, height: 900 }, colorScheme: "light" },
    { name: "1440px-dark", viewport: { width: 1440, height: 900 }, colorScheme: "dark" },
    { name: "375px-light", viewport: { width: 375, height: 812 }, colorScheme: "light" },
    { name: "375px-dark", viewport: { width: 375, height: 812 }, colorScheme: "dark" }
  ];

  for (const cfg of matrix) {
    const context = await browser.newContext({
      viewport: cfg.viewport,
      colorScheme: cfg.colorScheme,
      reducedMotion: "no-preference"
    });
    const page = await context.newPage();
    const collector = attachErrorCollectors(page);

    try {
      await page.goto(baseUrl, { waitUntil: "networkidle" });

      // Caliber Duo fonts loaded
      const loadedFamilies = await page.evaluate(async () => {
        await document.fonts.ready;
        return [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/['"]/g, ""));
      });
      assert.ok(loadedFamilies.includes("Caliber Display"), `${cfg.name}: Caliber Display font not loaded`);
      assert.ok(loadedFamilies.includes("Caliber Text"), `${cfg.name}: Caliber Text font not loaded`);

      // Theme & Obsidian-first + #64748B 3.75:1 interactive control border verification
      const themeTokens = await page.evaluate(() => {
        const bodyBg = getComputedStyle(document.body).backgroundColor;
        const cardBg = getComputedStyle(document.querySelector(".login-card")).backgroundColor;
        const inputBorder = getComputedStyle(document.getElementById("username")).borderTopColor;
        const wrapperRect = document.querySelector(".login-wrapper").getBoundingClientRect();
        return { bodyBg, cardBg, inputBorder, wrapperHeight: wrapperRect.height, vh: window.innerHeight };
      });
      assert.ok(themeTokens.wrapperHeight >= themeTokens.vh - 1, `${cfg.name}: login-wrapper must span >= 100svh`);
      if (cfg.colorScheme === "dark") {
        assert.strictEqual(themeTokens.bodyBg, "rgb(15, 23, 42)", `${cfg.name}: dark base must be Stealth Obsidian #0F172A`);
        assert.strictEqual(themeTokens.cardBg, "rgb(22, 32, 51)", `${cfg.name}: dark card must be #162033`);
        assert.strictEqual(themeTokens.inputBorder, "rgb(100, 116, 139)", `${cfg.name}: dark interactive control border must be #64748B (3.75:1)`);
      } else {
        assert.strictEqual(themeTokens.bodyBg, "rgb(248, 250, 252)", `${cfg.name}: light base canvas mismatch`);
        assert.strictEqual(themeTokens.cardBg, "rgb(255, 255, 255)", `${cfg.name}: light surface mismatch`);
      }

      // Login labels + single primary CTA + overflow check (with error visible)
      await assertPersistentLabelAbove(page, "username", cfg.name);
      await assertPersistentLabelAbove(page, "password", cfg.name);
      const loginPrimaryCtas = await page.locator("#login-view .primary-btn").count();
      assert.strictEqual(loginPrimaryCtas, 1, `${cfg.name}: login screen must have exactly 1 primary CTA`);

      await page.click("#login-btn");
      await page.waitForSelector("#login-error:not(.hidden)");
      await assertNoHorizontalOverflow(page, `${cfg.name} login-error`);

      // Visible :focus-visible keyboard traversal on login
      await page.focus("#username");
      await page.keyboard.press("Tab");
      const pwdFocus = await page.evaluate(() => {
        const el = document.activeElement;
        const st = getComputedStyle(el);
        return {
          id: el.id,
          matchesFocusVisible: el.matches(":focus-visible"),
          outlineStyle: st.outlineStyle,
          outlineWidth: parseFloat(st.outlineWidth)
        };
      });
      assert.strictEqual(pwdFocus.id, "password", `${cfg.name}: Tab should move focus from username to password`);
      assert.ok(pwdFocus.matchesFocusVisible, `${cfg.name}: keyboard focus must trigger :focus-visible`);
      assert.ok(pwdFocus.outlineStyle !== "none" && pwdFocus.outlineWidth >= 2, `${cfg.name}: visible :focus-visible outline required (${JSON.stringify(pwdFocus)})`);

      // Authenticate and inspect Catalog
      await loginAs(page, DEMO_STUDENT_EMAIL, DEMO_STUDENT_PASS);
      await assertPersistentLabelAbove(page, "search-input", cfg.name);
      await assertPersistentLabelAbove(page, "category-filter", cfg.name);
      await assertNoHorizontalOverflow(page, `${cfg.name} catalog`);

      // Single primary CTA per product card + tabular-nums slashed-zero + right-aligned price
      const catalogAudit = await page.evaluate(() => {
        const cards = [...document.querySelectorAll(".product-card")];
        const ctaCounts = cards.map((c) => c.querySelectorAll("button").length);
        const priceEl = document.querySelector(".product-price");
        const priceStyle = getComputedStyle(priceEl);
        return {
          cardCount: cards.length,
          allSingleCta: ctaCounts.every((n) => n === 1),
          fontVariantNumeric: priceStyle.fontVariantNumeric,
          textAlign: priceStyle.textAlign
        };
      });
      assert.strictEqual(catalogAudit.cardCount, 12, `${cfg.name}: expected 12 product cards`);
      assert.ok(catalogAudit.allSingleCta, `${cfg.name}: every product card must have exactly 1 primary CTA`);
      assert.ok(catalogAudit.fontVariantNumeric.includes("tabular-nums"), `${cfg.name}: price must use tabular-nums`);
      assert.ok(catalogAudit.fontVariantNumeric.includes("slashed-zero"), `${cfg.name}: price must use slashed-zero`);
      assert.strictEqual(catalogAudit.textAlign, "right", `${cfg.name}: price must be right-aligned`);

      // Keyboard Tab traversal on authenticated shell nav buttons
      await page.focus("#nav-products");
      await page.keyboard.press("Tab");
      const navFocus = await page.evaluate(() => {
        const el = document.activeElement;
        const st = getComputedStyle(el);
        return {
          id: el.id,
          matchesFocusVisible: el.matches(":focus-visible"),
          outlineStyle: st.outlineStyle,
          outlineWidth: parseFloat(st.outlineWidth)
        };
      });
      assert.strictEqual(navFocus.id, "nav-cart", `${cfg.name}: Tab should advance from nav-products to nav-cart`);
      assert.ok(navFocus.matchesFocusVisible && navFocus.outlineStyle !== "none" && navFocus.outlineWidth >= 2, `${cfg.name}: nav :focus-visible outline required`);

      // Add item -> Cart view checks
      await page.click("#add-mechanical-keyboard");
      await page.click("#add-wireless-mouse");
      await page.click("#nav-cart");
      await page.waitForSelector("#cart-section:not(.hidden)");
      await assertNoHorizontalOverflow(page, `${cfg.name} cart`);
      await assertPersistentLabelAbove(page, "full-name", cfg.name);
      await assertPersistentLabelAbove(page, "street-address", cfg.name);
      await assertPersistentLabelAbove(page, "city", cfg.name);
      await assertPersistentLabelAbove(page, "country", cfg.name);

      // Cart totals tabular-nums right-aligned + destructive Remove pushed opposite qty controls + single primary CTA
      const cartAudit = await page.evaluate(() => {
        const totalStyle = getComputedStyle(document.getElementById("cart-total"));
        const incRect = document.querySelector('[data-testid="qty-inc-mechanical-keyboard"]').getBoundingClientRect();
        const remRect = document.querySelector('[data-testid="remove-item-mechanical-keyboard"]').getBoundingClientRect();
        const primaryCount = document.querySelectorAll("#cart-section .primary-btn").length;
        return {
          fontVariantNumeric: totalStyle.fontVariantNumeric,
          textAlign: totalStyle.textAlign,
          gapPx: remRect.left - incRect.right,
          primaryCount
        };
      });
      assert.ok(cartAudit.fontVariantNumeric.includes("tabular-nums") && cartAudit.fontVariantNumeric.includes("slashed-zero"), `${cfg.name}: cart total must use tabular-nums slashed-zero`);
      assert.strictEqual(cartAudit.textAlign, "right", `${cfg.name}: cart total must be right-aligned`);
      assert.ok(cartAudit.gapPx >= 16, `${cfg.name}: destructive Remove must be separated opposite qty controls (gap=${cartAudit.gapPx}px)`);
      assert.strictEqual(cartAudit.primaryCount, 1, `${cfg.name}: cart view must have exactly 1 primary CTA`);

      // Confirm Order -> ConfirmPulse animation check + zero overflow
      await page.click("#place-order-btn");
      await page.waitForSelector("#order-confirmation:not(.hidden)");
      await assertNoHorizontalOverflow(page, `${cfg.name} confirmation`);
      const pulseInfo = await page.evaluate(() => {
        const icon = document.querySelector(".confirmation-icon");
        const st = getComputedStyle(icon);
        return { animationName: st.animationName, animationIterationCount: st.animationIterationCount };
      });
      assert.strictEqual(pulseInfo.animationName, "caliber-confirm-pulse", `${cfg.name}: ConfirmPulse animation must be active`);
      assert.strictEqual(pulseInfo.animationIterationCount, "1", `${cfg.name}: ConfirmPulse must be single-shot`);

      // Orders history -> tabular-nums right-aligned total + zero overflow
      await page.click("#view-orders-btn");
      await page.waitForSelector("#orders-section:not(.hidden)");
      await assertNoHorizontalOverflow(page, `${cfg.name} orders`);
      const orderAudit = await page.evaluate(() => {
        const st = getComputedStyle(document.querySelector(".order-row-total"));
        return { fontVariantNumeric: st.fontVariantNumeric, textAlign: st.textAlign };
      });
      assert.ok(orderAudit.fontVariantNumeric.includes("tabular-nums") && orderAudit.fontVariantNumeric.includes("slashed-zero"), `${cfg.name}: order row total must use tabular-nums slashed-zero`);
      assert.strictEqual(orderAudit.textAlign, "right", `${cfg.name}: order row total must be right-aligned`);

      collector.assertClean(`Caliber UX [${cfg.name}]`);
    } finally {
      await context.close();
    }
  }

  // FrequencyZeroGate: prefers-reduced-motion: reduce -> zero-duration transitions & animations
  const reducedCtx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: "dark",
    reducedMotion: "reduce"
  });
  const reducedPage = await reducedCtx.newPage();
  const reducedCollector = attachErrorCollectors(reducedPage);
  try {
    await reducedPage.goto(baseUrl, { waitUntil: "networkidle" });
    await loginAs(reducedPage, DEMO_STUDENT_EMAIL, DEMO_STUDENT_PASS);
    await reducedPage.click("#add-mechanical-keyboard");
    await reducedPage.click("#nav-cart");
    await reducedPage.click("#place-order-btn");
    await reducedPage.waitForSelector("#order-confirmation:not(.hidden)");

    const durations = await reducedPage.evaluate(() => {
      const check = (sel) => {
        const el = document.querySelector(sel);
        const st = getComputedStyle(el);
        return { transitionDuration: st.transitionDuration, animationDuration: st.animationDuration };
      };
      return {
        primaryBtn: check("#view-orders-btn"),
        navBtn: check("#nav-products"),
        confirmIcon: check(".confirmation-icon"),
        card: check(".product-card")
      };
    });
    for (const [key, val] of Object.entries(durations)) {
      assert.ok(
        val.transitionDuration.split(",").every((d) => parseFloat(d) === 0),
        `FrequencyZeroGate: ${key} transitionDuration must be 0s (got ${val.transitionDuration})`
      );
      assert.ok(
        val.animationDuration.split(",").every((d) => parseFloat(d) === 0),
        `FrequencyZeroGate: ${key} animationDuration must be 0s (got ${val.animationDuration})`
      );
    }
    reducedCollector.assertClean("FrequencyZeroGate reduced-motion");
  } finally {
    await reducedCtx.close();
  }

  console.log("PASS [Suite 1 / #17]: Caliber v2.1 UX (1440px & 375px Light/Dark + FrequencyZeroGate + ConfirmPulse + :focus-visible)");
}

async function runFullJourneySuite(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await context.newPage();
  const collector = attachErrorCollectors(page);

  try {
    await page.goto(baseUrl, { waitUntil: "networkidle" });

    // Negative login validations
    for (const [email, pwd, caseName] of [
      ["", "", "empty credentials"],
      [DEMO_STUDENT_EMAIL, "WrongPass!", "wrong password"],
      [DEMO_UNKNOWN_EMAIL, DEMO_STUDENT_PASS, "unknown email"]
    ]) {
      await page.fill("#username", email);
      await page.fill("#password", pwd);
      await page.click("#login-btn");
      await page.waitForSelector("#login-error:not(.hidden)");
      const errText = (await page.textContent("#login-error")).trim();
      assert.strictEqual(errText, "Invalid email or password. Please try again.", `Negative login (${caseName})`);
      const storedUser = await page.evaluate(() => localStorage.getItem("automatest_user"));
      assert.strictEqual(storedUser, null, `Negative login (${caseName}) must not persist user`);
    }

    // Valid student login + reload persistence
    await loginAs(page, DEMO_STUDENT_EMAIL, DEMO_STUDENT_PASS);
    assert.strictEqual((await page.textContent("#nav-user")).trim(), "Automatest Student");
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector("#app-shell:not(.hidden)");
    assert.strictEqual((await page.textContent("#nav-user")).trim(), "Automatest Student");

    // 1920x1080 scroll-fold invariant + catalog search & category filters
    const lastCardTop = await page.evaluate(() => {
      const card = document.getElementById("card-ergonomic-footrest");
      return card.getBoundingClientRect().top + window.scrollY;
    });
    assert.ok(lastCardTop > 1080, `Bottom catalog row must sit below 1920x1080 fold (top=${lastCardTop})`);

    await page.selectOption("#category-filter", "ergonomics");
    assert.strictEqual(await page.locator(".product-card").count(), 4, "ergonomics filter should show 4 items");

    await page.selectOption("#category-filter", "displays");
    await page.fill("#search-input", "monitor");
    assert.strictEqual(await page.locator(".product-card").count(), 1, "displays + 'monitor' should show 1 item");
    assert.ok(await page.locator('[data-testid="product-card-4k-monitor"]').isVisible());

    await page.fill("#search-input", "nonexistent-item-xyz");
    assert.strictEqual(await page.locator(".product-card").count(), 0, "non-matching search should show 0 items");

    await page.fill("#search-input", "");
    await page.selectOption("#category-filter", "all");
    assert.strictEqual(await page.locator(".product-card").count(), 12, "reset filter should restore 12 items");

    // Cart add/inc/dec/remove + full reload durability
    await page.click("#add-mechanical-keyboard");
    await page.click("#add-wireless-mouse");
    await page.click("#add-laptop-stand");
    assert.strictEqual((await page.textContent("#cart-badge")).trim(), "3");

    await page.click("#nav-cart");
    await page.waitForSelector("#cart-section:not(.hidden)");
    assert.strictEqual((await page.textContent("#cart-total")).trim(), "$297.00");

    await page.click('[data-testid="qty-inc-mechanical-keyboard"]');
    assert.strictEqual((await page.textContent('[data-testid="cart-qty-mechanical-keyboard"]')).trim(), "2");
    assert.strictEqual((await page.textContent("#cart-total")).trim(), "$446.00");

    await page.click('[data-testid="qty-dec-wireless-mouse"]');
    assert.strictEqual(await page.locator('[data-testid="cart-item-wireless-mouse"]').count(), 0, "qty 0 must remove item");
    assert.strictEqual((await page.textContent("#cart-total")).trim(), "$357.00");

    await page.click('[data-testid="remove-item-laptop-stand"]');
    assert.strictEqual(await page.locator('[data-testid="cart-item-laptop-stand"]').count(), 0, "Remove button must remove item");
    assert.strictEqual((await page.textContent("#cart-total")).trim(), "$298.00");
    assert.strictEqual((await page.textContent("#cart-badge")).trim(), "2");

    // Full reload preserves cart in localStorage
    await page.reload({ waitUntil: "networkidle" });
    assert.strictEqual((await page.textContent("#cart-badge")).trim(), "2");
    await page.click("#nav-cart");
    assert.strictEqual((await page.textContent("#cart-total")).trim(), "$298.00");

    // Checkout with customized synthetic shipping
    await page.fill("#full-name", "Demo QA Lead");
    await page.fill("#street-address", "Test Park Building 12");
    await page.fill("#city", "Alexandria");
    await page.selectOption("#country", "Germany");
    await page.click("#place-order-btn");

    await page.waitForSelector("#order-confirmation:not(.hidden)");
    const orderId = (await page.textContent("#order-id")).trim();
    assert.match(orderId, /^ORD-[A-Z2-9]{8}$/, `Unexpected orderId format: ${orderId}`);
    assert.strictEqual((await page.textContent("#order-status")).trim(), "Confirmed");
    assert.strictEqual((await page.textContent("#order-total")).trim(), "$298.00");
    assert.strictEqual((await page.textContent("#cart-badge")).trim(), "0");

    // Orders history & persistence across reload + logout + QA Engineer login
    await page.click("#view-orders-btn");
    await page.waitForSelector("#orders-section:not(.hidden)");
    const firstOrderRow = page.locator('[data-testid="order-row"]').first();
    assert.strictEqual((await firstOrderRow.locator('[data-testid="order-row-id"]').textContent()).trim(), orderId);
    assert.strictEqual((await firstOrderRow.locator('[data-testid="order-row-total"]').textContent()).trim(), "$298.00");
    assert.ok((await firstOrderRow.textContent()).includes("Demo QA Lead · Alexandria · Germany"));

    await page.reload({ waitUntil: "networkidle" });
    await page.click("#logout-btn");
    await page.waitForSelector("#login-view:not(.hidden)");

    await loginAs(page, DEMO_ENGINEER_EMAIL, DEMO_ENGINEER_PASS);
    assert.strictEqual((await page.textContent("#nav-user")).trim(), "QA Engineer");
    await page.click("#nav-orders");
    await page.waitForSelector("#orders-section:not(.hidden)");
    assert.strictEqual(await page.locator('[data-testid="order-row"]').count(), 1, "Orders must persist across logout/login");
    assert.strictEqual((await page.locator('[data-testid="order-row-id"]').first().textContent()).trim(), orderId);

    // Clear orders & empty cart state
    await page.click("#clear-orders-btn");
    await page.waitForSelector("#no-orders-msg:not(.hidden)");
    assert.strictEqual((await page.textContent("#no-orders-msg")).trim(), "No orders placed yet.");
    assert.strictEqual(await page.evaluate(() => localStorage.getItem("automatest_orders")), null);

    await page.click("#nav-cart");
    await page.waitForSelector("#empty-cart-msg:not(.hidden)");
    assert.strictEqual((await page.textContent("#empty-cart-msg")).trim(), "Your cart is empty.");
    assert.ok(await page.locator("#shipping-panel.hidden").count() === 1, "Shipping panel must hide when cart empty");
    assert.strictEqual((await page.textContent("#cart-total")).trim(), "$0.00");

    // Deterministic /__benchmark/seed-state fixture hydration check
    const seedRes = await fetch(`${baseUrl}/__benchmark/seed-state?preset=student-cart`);
    assert.strictEqual(seedRes.status, 200);
    const seedPayload = await seedRes.json();
    await page.evaluate((storage) => {
      localStorage.setItem("automatest_user", JSON.stringify(storage.automatest_user));
      localStorage.setItem("automatest_cart", JSON.stringify(storage.automatest_cart));
      localStorage.setItem("automatest_orders", JSON.stringify(storage.automatest_orders));
    }, seedPayload.storage);
    await page.reload({ waitUntil: "networkidle" });
    assert.strictEqual((await page.textContent("#nav-user")).trim(), "Automatest Student");
    assert.strictEqual((await page.textContent("#cart-badge")).trim(), "2");

    collector.assertClean("Full Storefront Journey");
  } finally {
    await context.close();
  }

  console.log("PASS [Suite 2 / #18]: Full Browser E2E Storefront Journey, localStorage Durability & Negative Validation");
}

async function runBenchmarkDeterminismSuite(browser, defaultBaseUrl) {
  // 1. Default mode has zero artificial delay and runtime/probe endpoints disabled (404)
  assert.strictEqual((await fetch(`${defaultBaseUrl}/__benchmark/runtime.js`)).status, 404);
  assert.strictEqual((await fetch(`${defaultBaseUrl}/__benchmark/probe`)).status, 404);

  const t0 = Date.now();
  const fastCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const fastPage = await fastCtx.newPage();
  const fastCollector = attachErrorCollectors(fastPage);
  try {
    await fastPage.goto(defaultBaseUrl, { waitUntil: "domcontentloaded" });
    const elapsedMs = Date.now() - t0;
    const hasShopReady = await fastPage.evaluate(() => document.documentElement.dataset.shopReady ?? null);
    assert.strictEqual(hasShopReady, null, "Default mode must not inject benchmark runtime script");
    assert.ok(elapsedMs < 2000, `Default mode should load cleanly without artificial delay (${elapsedMs}ms)`);
    fastCollector.assertClean("Default zero-delay mode");
  } finally {
    await fastCtx.close();
  }

  // 2. Query-flag opt-in deterministic fault & latency repeatability across two independent browser runs
  const seedPayload = await (await fetch(`${defaultBaseUrl}/__benchmark/seed-state?preset=student-cart`)).json();
  const runFaultJourney = async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const collector = attachErrorCollectors(page);
    try {
      await page.goto(`${defaultBaseUrl}/`, { waitUntil: "domcontentloaded" });
      await page.evaluate((storage) => {
        localStorage.setItem("automatest_user", JSON.stringify(storage.automatest_user));
        localStorage.setItem("automatest_cart", JSON.stringify(storage.automatest_cart));
        localStorage.setItem("automatest_orders", JSON.stringify(storage.automatest_orders));
      }, seedPayload.storage);

      await page.goto(`${defaultBaseUrl}/?bench_latency_ms=45&bench_fault_rate=60&bench_seed=42#cart`, {
        waitUntil: "networkidle"
      });
      await page.waitForFunction(() => document.documentElement.dataset.shopReady === "true");
      await page.waitForSelector("#place-order-btn:visible");

      const attemptOutcomes = [];
      let orderId = null;
      for (let attempt = 0; attempt < 10; attempt++) {
        await page.click("#place-order-btn");
        const confirmed = await page.evaluate(() => !document.getElementById("order-confirmation").classList.contains("hidden"));
        if (confirmed) {
          attemptOutcomes.push("ok");
          orderId = (await page.textContent("#order-id")).trim();
          break;
        }
        const alertVisible = await page.evaluate(() => {
          const el = document.getElementById("transient-fault-alert");
          return Boolean(el && !el.classList.contains("hidden"));
        });
        assert.ok(alertVisible, "Intercepted transient checkout fault must display accessible alert");
        attemptOutcomes.push("fault");
      }
      assert.ok(orderId, "Checkout must recover deterministically after transient faults");
      const createdAt = await page.evaluate(() => JSON.parse(localStorage.getItem("automatest_orders"))[0].createdAt);
      assert.strictEqual(createdAt, "2026-01-01T00:00:00.000Z");
      collector.assertClean("Query-flag fault journey");
      return { attemptOutcomes, orderId };
    } finally {
      await ctx.close();
    }
  };

  const run1 = await runFaultJourney();
  const run2 = await runFaultJourney();
  assert.deepStrictEqual(run1, run2, "Identical seed must reproduce exact fault retry sequence and orderId");
  assert.ok(run1.attemptOutcomes.includes("fault"), "60% fault rate with seed=42 should inject at least one transient fault");

  // 3. Dedicated server with full-chaos + D6: probe reset repeatability + browser D5/D6 verification
  const chaosServer = await startServer([
    "--benchmark-preset=full-chaos",
    "--benchmark-dom-latency-ms=20",
    "--benchmark-fault-rate=60",
    "--benchmark-negative-oracle=D6",
    "--benchmark-seed=42"
  ]);
  try {
    const collectProbes = async () => {
      const results = [];
      for (let i = 0; i < 6; i++) {
        const res = await fetch(`${chaosServer.baseUrl}/__benchmark/probe`);
        const body = await res.json();
        results.push({ status: res.status, ...body });
      }
      return results;
    };

    const probes1 = await collectProbes();
    const resetRes = await fetch(`${chaosServer.baseUrl}/__benchmark/reset`, { method: "POST" });
    assert.strictEqual(resetRes.status, 200);
    const probes2 = await collectProbes();
    assert.deepStrictEqual(probes1, probes2, "Probe fault/delay sequence must repeat identically after /__benchmark/reset");

    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const collector = attachErrorCollectors(page);
    try {
      await page.goto(`${chaosServer.baseUrl}/`, { waitUntil: "networkidle" });
      await page.waitForFunction(() => document.documentElement.dataset.shopReady === "true");

      // Verify D1/D2/D3/D4 mutations active in live DOM
      const mutationCheck = await page.evaluate(() => {
        const hasRenamedUser = !document.getElementById("username") && Boolean(document.querySelector('input[id^="username-"]'));
        const hasLayoutFrame = document.querySelectorAll(".layout-frame").length >= 1;
        const submitText = document.querySelector('button[type="submit"]').textContent.trim();
        return { hasRenamedUser, hasLayoutFrame, submitText };
      });
      assert.ok(mutationCheck.hasRenamedUser, "D5 must deterministically suffix element IDs");
      assert.ok(mutationCheck.hasLayoutFrame, "D5 must wrap cards in .layout-frame");
      assert.strictEqual(mutationCheck.submitText, "Log In", "D5 must shift 'Sign In' copy to 'Log In'");

      // Seed cart & checkout to confirm D6 negative oracle ($89.00 instead of $238.00) with transient retries
      await page.evaluate((storage) => {
        localStorage.setItem("automatest_user", JSON.stringify(storage.automatest_user));
        localStorage.setItem("automatest_cart", JSON.stringify(storage.automatest_cart));
        localStorage.setItem("automatest_orders", JSON.stringify(storage.automatest_orders));
        window.location.hash = "#cart";
      }, seedPayload.storage);
      await page.reload({ waitUntil: "networkidle" });
      await page.waitForFunction(() => document.documentElement.dataset.shopReady === "true");

      const placeOrderBtn = page.locator('button[id^="place-order-btn-"]');
      assert.strictEqual((await placeOrderBtn.textContent()).trim(), "Submit Order");
      let confirmedChaos = false;
      let sawTransientAlert = false;
      for (let i = 0; i < 10; i++) {
        await placeOrderBtn.click();
        confirmedChaos = await page.evaluate(() => {
          const sec = document.querySelector('section[id^="order-confirmation-"]');
          return Boolean(sec && !sec.classList.contains("hidden"));
        });
        if (confirmedChaos) break;
        const alertVisible = await page.evaluate(() => {
          const el = document.getElementById("transient-fault-alert");
          return Boolean(el && !el.classList.contains("hidden"));
        });
        assert.ok(alertVisible, "Full-chaos checkout fault must display unmutated #transient-fault-alert");
        sawTransientAlert = true;
      }
      assert.ok(confirmedChaos, "Full-chaos checkout must eventually confirm after deterministic retries");
      assert.ok(sawTransientAlert, "Full-chaos 60% fault rate with seed=42 should trigger at least one transient alert");
      const d6Total = (await page.locator('[id^="order-total-"]').textContent()).trim();
      assert.strictEqual(d6Total, "$89.00", "D6 negative oracle must subtract first item unit price ($238 -> $89)");
      collector.assertClean("Full-chaos + D6 browser journey");
    } finally {
      await ctx.close();
    }
  } finally {
    await chaosServer.stop();
  }

  console.log("PASS [Suite 3 / #19]: Deterministic Benchmark Controls, Fault Injection, Latency Profiles & Test Hooks");
}

async function main() {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined;
  const browser = await chromium.launch({ headless: true, executablePath });
  let defaultServer = null;

  try {
    defaultServer = await startServer();
    await runCaliberUxSuite(browser, defaultServer.baseUrl);
    await runFullJourneySuite(browser, defaultServer.baseUrl);
    await runBenchmarkDeterminismSuite(browser, defaultServer.baseUrl);
    console.log("ALL PLAYWRIGHT E2E SUITES PASSED (0 console/page/network errors).");
  } finally {
    if (defaultServer) {
      await defaultServer.stop();
    }
    await browser.close();
  }
}

main().catch((err) => {
  console.error("E2E FAILURE:", err);
  process.exit(1);
});
