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
 *  - #20: Strict HTTP security headers (CSP, X-Content-Type-Options, Referrer-Policy,
 *         X-Frame-Options, Permissions-Policy) and containerized storefront browser verification.
 *  - #21: Persistent Light/Stealth-Obsidian Dark theme toggle, zero-FOWT reload persistence,
 *         lockup SVG swapping, and computed WCAG 2.2 AA (>= 4.5:1 text) + SC 1.4.11 (>= 3.0:1
 *         UI borders) contrast audit across all views.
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
        const navMinHeight = parseFloat(getComputedStyle(document.querySelector(".top-navbar")).minHeight) || 0;
        return { hasRenamedUser, hasLayoutFrame, submitText, navMinHeight };
      });
      assert.ok(mutationCheck.hasRenamedUser, "D5 must deterministically suffix element IDs");
      assert.ok(mutationCheck.hasLayoutFrame, "D5 must wrap cards in .layout-frame");
      assert.strictEqual(mutationCheck.submitText, "Log In", "D5 must shift 'Sign In' copy to 'Log In'");
      assert.ok(mutationCheck.navMinHeight >= 96, `D5 constructable stylesheet must apply under strict style-src 'self' CSP (minHeight=${mutationCheck.navMinHeight})`);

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

async function runSecurityHeadersSuite(baseUrl) {
  const endpoints = [
    "/",
    "/styles.css",
    "/app.js",
    "/theme.js",
    "/health",
    "/healthz",
    "/favicon.svg",
    "/automatest-lockup-light.svg",
    "/automatest-lockup-dark.svg"
  ];
  for (const ep of endpoints) {
    const res = await fetch(`${baseUrl}${ep}`);
    assert.strictEqual(res.status, 200, `Security headers check expected 200 on ${ep}`);
    const csp = res.headers.get("content-security-policy") || "";
    for (const directive of [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self'",
      "img-src 'self'",
      "font-src 'self'",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'"
    ]) {
      assert.ok(csp.includes(directive), `${ep}: missing ${directive} in CSP (${csp})`);
    }
    assert.ok(!csp.includes("unsafe-inline") && !csp.includes("unsafe-eval"), `${ep}: CSP must forbid unsafe-inline/unsafe-eval`);
    assert.strictEqual(res.headers.get("x-content-type-options"), "nosniff", `${ep}: missing X-Content-Type-Options: nosniff`);
    assert.strictEqual(res.headers.get("referrer-policy"), "no-referrer", `${ep}: missing Referrer-Policy`);
    assert.strictEqual(res.headers.get("x-frame-options"), "DENY", `${ep}: missing X-Frame-Options: DENY`);
    assert.ok((res.headers.get("permissions-policy") || "").includes("camera=()"), `${ep}: missing Permissions-Policy`);
  }

  const missing = await fetch(`${baseUrl}/nonexistent-security-probe`);
  assert.strictEqual(missing.status, 404);
  assert.strictEqual(missing.headers.get("x-content-type-options"), "nosniff");
  assert.strictEqual(missing.headers.get("x-frame-options"), "DENY");
  assert.ok((missing.headers.get("content-security-policy") || "").includes("default-src 'self'"));

  console.log("PASS [Suite 4 / #20]: Strict HTTP Security Headers (CSP, nosniff, Referrer-Policy, X-Frame-Options, Permissions-Policy)");
}

async function auditComputedWcagContrast(page, expectedTheme, screenLabel) {
  // Wait for any in-flight CSS color/border transitions (e.g. 140ms .nav-btn active change) to settle.
  await page.evaluate(async () => {
    if (typeof document.getAnimations !== "function") return;
    const transitions = document.getAnimations().filter(
      (a) => typeof CSSTransition !== "undefined" && a instanceof CSSTransition
    );
    await Promise.all(transitions.map((a) => a.finished.catch(() => {})));
  });

  const report = await page.evaluate((theme) => {
    function parseRgba(str) {
      if (!str || str === "transparent" || str === "none") return null;
      const m = str.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
      if (!m) return null;
      return {
        r: Number(m[1]),
        g: Number(m[2]),
        b: Number(m[3]),
        a: m[4] === undefined ? 1 : Number(m[4])
      };
    }

    function composite(fg, bg) {
      const a = fg.a;
      return {
        r: fg.r * a + bg.r * (1 - a),
        g: fg.g * a + bg.g * (1 - a),
        b: fg.b * a + bg.b * (1 - a),
        a: 1
      };
    }

    function resolveOpaqueBgs(el) {
      const layers = [];
      let gradientStops = null;
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const st = getComputedStyle(cur);
        if (!gradientStops && st.backgroundImage && st.backgroundImage.includes("gradient(")) {
          const matches = [...st.backgroundImage.matchAll(/rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+(?:\s*,\s*[\d.]+)?\s*\)/gi)];
          const parsed = matches.map((m) => parseRgba(m[0])).filter((c) => c && c.a >= 0.999);
          if (parsed.length > 0) {
            gradientStops = parsed;
            break;
          }
        }
        const bg = parseRgba(st.backgroundColor);
        if (bg && bg.a > 0) {
          layers.push(bg);
          if (bg.a >= 0.999) break;
        }
        cur = cur.parentElement;
      }
      const bases = gradientStops || [theme === "dark" ? { r: 15, g: 23, b: 42, a: 1 } : { r: 248, g: 250, b: 252, a: 1 }];
      return bases.map((b) => {
        let out = b;
        for (let i = layers.length - 1; i >= 0; i--) {
          out = composite(layers[i], out);
        }
        return out;
      });
    }

    function relLum(c) {
      const ch = (v) => {
        const s = v / 255;
        return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
    }

    function contrast(a, b) {
      const la = relLum(a);
      const lb = relLum(b);
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    }

    function isVisible(el) {
      const st = getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || Number(st.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }

    const textSelectors = [
      "h1", "h2", "h3", "label", "p", "code",
      ".brand-pill", ".login-error", ".hint-role",
      ".nav-brand-title", ".nav-brand-tag", ".user-chip", ".nav-btn",
      ".theme-toggle-btn", ".primary-btn", ".add-to-cart-btn",
      ".category-badge", ".sku-code", ".product-title", ".product-desc", ".product-price",
      ".cart-item-title", ".cart-item-unit", ".cart-item-qty", ".cart-total-label", ".cart-total-value",
      ".qty-btn", ".remove-btn", ".danger-outline-btn",
      ".detail-label", ".detail-value", ".status-badge",
      ".order-row-id", ".order-row-meta", ".order-row-status", ".order-row-total"
    ];

    const textFailures = [];
    const darkSapphireTextViolations = [];
    const seenText = new Set();
    for (const sel of textSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (seenText.has(el) || !isVisible(el)) continue;
        seenText.add(el);
        const text = (el.textContent || "").trim();
        if (!text) continue;
        const st = getComputedStyle(el);
        const fgRaw = parseRgba(st.color);
        if (!fgRaw) continue;
        const bgs = resolveOpaqueBgs(el);
        for (const bg of bgs) {
          const fg = fgRaw.a < 1 ? composite(fgRaw, bg) : fgRaw;
          const ratio = contrast(fg, bg);
          if (ratio < 4.5) {
            textFailures.push({
              selector: sel,
              id: el.id || el.className,
              text: text.slice(0, 40),
              fg: st.color,
              bg: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})`,
              ratio: Number(ratio.toFixed(2))
            });
          }
          if (
            theme === "dark" &&
            Math.round(fg.r) === 0 &&
            Math.round(fg.g) === 85 &&
            Math.round(fg.b) === 150
          ) {
            darkSapphireTextViolations.push({ selector: sel, id: el.id || el.className, text: text.slice(0, 40) });
          }
        }
      }
    }

    const borderSelectors = [
      "input", "select", ".theme-toggle-btn", ".nav-btn", ".primary-btn",
      ".add-to-cart-btn", ".qty-btn", ".remove-btn", ".danger-outline-btn"
    ];
    const borderFailures = [];
    const seenBorder = new Set();
    for (const sel of borderSelectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (seenBorder.has(el) || !isVisible(el)) continue;
        seenBorder.add(el);
        const st = getComputedStyle(el);
        const borderW = parseFloat(st.borderTopWidth);
        if (!(borderW > 0)) {
          borderFailures.push({ selector: sel, id: el.id || el.className, reason: "borderWidth=0" });
          continue;
        }
        const bRaw = parseRgba(st.borderTopColor);
        if (!bRaw) continue;
        const parentBgs = resolveOpaqueBgs(el.parentElement || document.body);
        for (const parentBg of parentBgs) {
          const bCol = bRaw.a < 1 ? composite(bRaw, parentBg) : bRaw;
          const ratio = contrast(bCol, parentBg);
          if (ratio < 3.0) {
            borderFailures.push({
              selector: sel,
              id: el.id || el.className,
              border: st.borderTopColor,
              parentBg: `rgb(${Math.round(parentBg.r)}, ${Math.round(parentBg.g)}, ${Math.round(parentBg.b)})`,
              ratio: Number(ratio.toFixed(2))
            });
          }
        }
      }
    }

    const primaryBtnChecks = [];
    for (const btn of document.querySelectorAll(".primary-btn, .add-to-cart-btn")) {
      if (!isVisible(btn)) continue;
      const st = getComputedStyle(btn);
      primaryBtnChecks.push({
        id: btn.id || btn.className,
        bg: st.backgroundColor,
        color: st.color
      });
    }

    return {
      textCount: seenText.size,
      borderCount: seenBorder.size,
      textFailures,
      darkSapphireTextViolations,
      borderFailures,
      primaryBtnChecks
    };
  }, expectedTheme);

  assert.ok(report.textCount > 0, `${screenLabel} (${expectedTheme}): expected visible audited text elements`);
  assert.ok(report.borderCount > 0, `${screenLabel} (${expectedTheme}): expected visible audited interactive controls`);
  assert.deepStrictEqual(
    report.textFailures,
    [],
    `${screenLabel} (${expectedTheme}): WCAG 2.2 AA text contrast (< 4.5:1) failures: ${JSON.stringify(report.textFailures)}`
  );
  assert.deepStrictEqual(
    report.darkSapphireTextViolations,
    [],
    `${screenLabel} (${expectedTheme}): forbidden raw #005596 text on dark surface: ${JSON.stringify(report.darkSapphireTextViolations)}`
  );
  assert.deepStrictEqual(
    report.borderFailures,
    [],
    `${screenLabel} (${expectedTheme}): WCAG 2.2 SC 1.4.11 UI border contrast (< 3.0:1) failures: ${JSON.stringify(report.borderFailures)}`
  );
  for (const btn of report.primaryBtnChecks) {
    assert.strictEqual(btn.bg, "rgb(0, 85, 150)", `${screenLabel} (${expectedTheme}): primary CTA ${btn.id} fill must be #005596`);
    assert.strictEqual(btn.color, "rgb(255, 255, 255)", `${screenLabel} (${expectedTheme}): primary CTA ${btn.id} text must be #FFFFFF`);
  }
}

async function assertLockupVisibility(page, expectedTheme, scopeSelector, label) {
  const state = await page.evaluate((scope) => {
    const root = document.querySelector(scope);
    const lightImg = root.querySelector(".brand-lockup-light");
    const darkImg = root.querySelector(".brand-lockup-dark");
    const lSt = getComputedStyle(lightImg);
    const dSt = getComputedStyle(darkImg);
    return {
      lightSrc: lightImg.getAttribute("src"),
      darkSrc: darkImg.getAttribute("src"),
      lightVisible: lSt.display !== "none" && lightImg.getBoundingClientRect().width > 0 && lightImg.naturalWidth > 0,
      darkVisible: dSt.display !== "none" && darkImg.getBoundingClientRect().width > 0 && darkImg.naturalWidth > 0
    };
  }, scopeSelector);

  assert.strictEqual(state.lightSrc, "/automatest-lockup-light.svg", `${label}: light lockup src mismatch`);
  assert.strictEqual(state.darkSrc, "/automatest-lockup-dark.svg", `${label}: dark lockup src mismatch`);
  if (expectedTheme === "dark") {
    assert.ok(state.darkVisible && !state.lightVisible, `${label}: dark theme must show dark lockup only (${JSON.stringify(state)})`);
  } else {
    assert.ok(state.lightVisible && !state.darkVisible, `${label}: light theme must show light lockup only (${JSON.stringify(state)})`);
  }
}

async function runThemeToggleAndContrastSuite(browser, baseUrl) {
  // Start with OS preference = light, toggle -> dark, reload -> verify zero-FOWT persistence,
  // audit every screen in Dark, then toggle -> light in authenticated shell, reload, audit every screen in Light.
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: "light"
  });

  // Track theme attribute timeline from parser start to prove zero flash-of-wrong-theme before <body> parses.
  await context.addInitScript(() => {
    window.__themeHistory = [];
    window.__themeAtBodyParse = null;
    const record = () => {
      const root = document.documentElement;
      const val = root ? root.getAttribute("data-theme") : null;
      if (val && window.__themeHistory[window.__themeHistory.length - 1] !== val) {
        window.__themeHistory.push(val);
      }
      if (document.body && window.__themeAtBodyParse === null) {
        window.__themeAtBodyParse = val;
      }
    };
    const obs = new MutationObserver(record);
    obs.observe(document, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-theme"]
    });
    record();
  });

  const page = await context.newPage();
  const collector = attachErrorCollectors(page);

  try {
    await page.goto(baseUrl, { waitUntil: "networkidle" });

    // Initial state matches OS light + WCAG 2.2 SC 2.5.3 consistent toggle button name & aria-pressed
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.theme), "light");
    assert.strictEqual(await page.getAttribute("#theme-toggle-login", "aria-pressed"), "false");
    assert.strictEqual(await page.getAttribute("#theme-toggle-login", "aria-label"), null);
    assert.strictEqual((await page.textContent("#theme-toggle-login")).trim(), "Dark Mode");
    assert.strictEqual(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(248, 250, 252)");
    assert.strictEqual(await page.evaluate(() => getComputedStyle(document.querySelector(".login-card")).backgroundColor), "rgb(255, 255, 255)");
    await assertLockupVisibility(page, "light", "#login-view", "login initial light");
    await page.click("#login-btn");
    await page.waitForSelector("#login-error:not(.hidden)");
    await auditComputedWcagContrast(page, "light", "login-screen");

    // Toggle Light -> Dark on login screen
    await page.click("#theme-toggle-login");
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.theme), "dark");
    assert.strictEqual(await page.getAttribute("#theme-toggle-login", "aria-pressed"), "true");
    assert.strictEqual((await page.textContent("#theme-toggle-login")).trim(), "Dark Mode");
    assert.strictEqual(await page.evaluate(() => localStorage.getItem("automatest_theme")), "dark");
    assert.strictEqual(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(15, 23, 42)");
    assert.strictEqual(await page.evaluate(() => getComputedStyle(document.querySelector(".login-card")).backgroundColor), "rgb(22, 32, 51)");
    assert.strictEqual(await page.evaluate(() => getComputedStyle(document.getElementById("username")).borderTopColor), "rgb(100, 116, 139)");
    await assertLockupVisibility(page, "dark", "#login-view", "login toggled dark");

    // Reload page under OS colorScheme: light — must persist dark with ZERO flash of light theme
    await page.reload({ waitUntil: "networkidle" });
    const darkReload = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      stored: localStorage.getItem("automatest_theme"),
      themeAtBodyParse: window.__themeAtBodyParse,
      history: window.__themeHistory,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      cardBg: getComputedStyle(document.querySelector(".login-card")).backgroundColor
    }));
    assert.strictEqual(darkReload.theme, "dark", "Dark theme must persist across reload");
    assert.strictEqual(darkReload.stored, "dark");
    assert.strictEqual(darkReload.themeAtBodyParse, "dark", "Dark theme must be active before <body> parses (zero FOWT)");
    assert.deepStrictEqual(darkReload.history, ["dark"], `Zero-FOWT violated on dark reload: ${JSON.stringify(darkReload.history)}`);
    assert.strictEqual(darkReload.bodyBg, "rgb(15, 23, 42)");
    assert.strictEqual(darkReload.cardBg, "rgb(22, 32, 51)");
    await assertLockupVisibility(page, "dark", "#login-view", "login persisted dark");

    await page.click("#login-btn");
    await page.waitForSelector("#login-error:not(.hidden)");
    await auditComputedWcagContrast(page, "dark", "login-screen");

    // Login & audit ALL authenticated screens in Stealth Obsidian Dark
    await loginAs(page, DEMO_STUDENT_EMAIL, DEMO_STUDENT_PASS);
    await assertLockupVisibility(page, "dark", ".top-navbar", "navbar persisted dark");
    await auditComputedWcagContrast(page, "dark", "catalog-screen");

    await page.click("#add-mechanical-keyboard");
    await page.click("#nav-cart");
    await page.waitForSelector("#cart-section:not(.hidden)");
    await auditComputedWcagContrast(page, "dark", "cart-screen");

    await page.click("#place-order-btn");
    await page.waitForSelector("#order-confirmation:not(.hidden)");
    await auditComputedWcagContrast(page, "dark", "confirmation-screen");

    await page.click("#view-orders-btn");
    await page.waitForSelector("#orders-section:not(.hidden)");
    await auditComputedWcagContrast(page, "dark", "orders-screen");

    // Toggle Dark -> Light in authenticated navbar, reload, verify zero-FOWT persistence + Light audit
    await page.click("#theme-toggle-nav");
    assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.theme), "light");
    assert.strictEqual(await page.evaluate(() => localStorage.getItem("automatest_theme")), "light");
    await assertLockupVisibility(page, "light", ".top-navbar", "navbar toggled light");

    await page.reload({ waitUntil: "networkidle" });
    const lightReload = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      stored: localStorage.getItem("automatest_theme"),
      themeAtBodyParse: window.__themeAtBodyParse,
      history: window.__themeHistory,
      bodyBg: getComputedStyle(document.body).backgroundColor
    }));
    assert.strictEqual(lightReload.theme, "light", "Light theme must persist across reload");
    assert.strictEqual(lightReload.stored, "light");
    assert.strictEqual(lightReload.themeAtBodyParse, "light", "Light theme must be active before <body> parses (zero FOWT)");
    assert.deepStrictEqual(lightReload.history, ["light"], `Zero-FOWT violated on light reload: ${JSON.stringify(lightReload.history)}`);
    assert.strictEqual(lightReload.bodyBg, "rgb(248, 250, 252)");
    await assertLockupVisibility(page, "light", ".top-navbar", "navbar persisted light");

    await auditComputedWcagContrast(page, "light", "catalog-screen");
    await page.click("#add-wireless-mouse");
    await page.click("#nav-cart");
    await page.waitForSelector("#cart-section:not(.hidden)");
    await auditComputedWcagContrast(page, "light", "cart-screen");
    await page.click("#place-order-btn");
    await page.waitForSelector("#order-confirmation:not(.hidden)");
    await auditComputedWcagContrast(page, "light", "confirmation-screen");
    await page.click("#view-orders-btn");
    await page.waitForSelector("#orders-section:not(.hidden)");
    await auditComputedWcagContrast(page, "light", "orders-screen");

    collector.assertClean("Theme Toggle & WCAG 2.2 Contrast Suite (OS light)");
  } finally {
    await context.close();
  }

  // Second context: OS prefers-color-scheme: dark -> toggle Light -> reload -> verify zero-FOWT & full Light contrast
  const osDarkCtx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: "dark"
  });
  await osDarkCtx.addInitScript(() => {
    window.__themeHistory = [];
    window.__themeAtBodyParse = null;
    const record = () => {
      const root = document.documentElement;
      const val = root ? root.getAttribute("data-theme") : null;
      if (val && window.__themeHistory[window.__themeHistory.length - 1] !== val) {
        window.__themeHistory.push(val);
      }
      if (document.body && window.__themeAtBodyParse === null) {
        window.__themeAtBodyParse = val;
      }
    };
    const obs = new MutationObserver(record);
    obs.observe(document, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-theme"]
    });
    record();
  });
  const osDarkPage = await osDarkCtx.newPage();
  const osDarkCollector = attachErrorCollectors(osDarkPage);
  try {
    await osDarkPage.goto(baseUrl, { waitUntil: "networkidle" });
    assert.strictEqual(await osDarkPage.evaluate(() => document.documentElement.dataset.theme), "dark");
    assert.strictEqual(await osDarkPage.getAttribute("#theme-toggle-login", "aria-pressed"), "true");
    await assertLockupVisibility(osDarkPage, "dark", "#login-view", "OS-dark initial dark");

    // Toggle Dark -> Light under OS dark, reload, prove zero-FOWT & full Light contrast parity
    await osDarkPage.click("#theme-toggle-login");
    assert.strictEqual(await osDarkPage.evaluate(() => document.documentElement.dataset.theme), "light");
    assert.strictEqual(await osDarkPage.getAttribute("#theme-toggle-login", "aria-pressed"), "false");
    await assertLockupVisibility(osDarkPage, "light", "#login-view", "OS-dark toggled light");

    await osDarkPage.reload({ waitUntil: "networkidle" });
    const osDarkReload = await osDarkPage.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      stored: localStorage.getItem("automatest_theme"),
      themeAtBodyParse: window.__themeAtBodyParse,
      history: window.__themeHistory,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      cardBg: getComputedStyle(document.querySelector(".login-card")).backgroundColor
    }));
    assert.strictEqual(osDarkReload.theme, "light", "Light theme must persist across reload under OS dark");
    assert.strictEqual(osDarkReload.stored, "light");
    assert.strictEqual(osDarkReload.themeAtBodyParse, "light", "Light theme must be active before <body> parses under OS dark");
    assert.deepStrictEqual(osDarkReload.history, ["light"], `Zero-FOWT violated on light reload under OS dark: ${JSON.stringify(osDarkReload.history)}`);
    assert.strictEqual(osDarkReload.bodyBg, "rgb(248, 250, 252)");
    assert.strictEqual(osDarkReload.cardBg, "rgb(255, 255, 255)");
    await assertLockupVisibility(osDarkPage, "light", "#login-view", "OS-dark persisted light");
    await osDarkPage.click("#login-btn");
    await osDarkPage.waitForSelector("#login-error:not(.hidden)");
    await auditComputedWcagContrast(osDarkPage, "light", "os-dark-login-light-override");

    await loginAs(osDarkPage, DEMO_STUDENT_EMAIL, DEMO_STUDENT_PASS);
    await assertLockupVisibility(osDarkPage, "light", ".top-navbar", "OS-dark navbar persisted light");
    await auditComputedWcagContrast(osDarkPage, "light", "os-dark-catalog-light-override");

    osDarkCollector.assertClean("Theme Toggle & WCAG 2.2 Contrast Suite (OS dark -> Light override)");
  } finally {
    await osDarkCtx.close();
  }

  console.log("PASS [Suite 5 / #21]: Persistent Light/Dark Theme Toggle, Zero-FOWT Reload (OS Light & OS Dark), Lockup Swap & WCAG 2.2 AA/SC 1.4.11 Contrast Gate");
}

async function main() {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined;
  const externalBaseUrl = (process.env.SHOP_BASE_URL || "").trim().replace(/\/+$/, "");
  const browser = await chromium.launch({ headless: true, executablePath });
  let defaultServer = null;

  try {
    const baseUrl = externalBaseUrl || (defaultServer = await startServer()).baseUrl;
    await runSecurityHeadersSuite(baseUrl);
    await runCaliberUxSuite(browser, baseUrl);
    await runThemeToggleAndContrastSuite(browser, baseUrl);
    await runFullJourneySuite(browser, baseUrl);
    if (!externalBaseUrl) {
      await runBenchmarkDeterminismSuite(browser, baseUrl);
    }
    console.log(
      externalBaseUrl
        ? `ALL CONTAINERIZED PLAYWRIGHT E2E SUITES PASSED against ${externalBaseUrl} (0 console/page/network errors).`
        : "ALL PLAYWRIGHT E2E SUITES PASSED (0 console/page/network errors)."
    );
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
