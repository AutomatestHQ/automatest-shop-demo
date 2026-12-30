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
 *  - #24: Caliber v2.1 UI physics (ConfirmPulse 220ms on Add-to-Cart, OpticalIconSwap 180ms on
 *         theme toggle, active_press_scale 0.97), strict reduced-motion 0ms fallback, Zero-CLS
 *         (<picture> dual-theme SVG lockups, CLS <= 0.01), and 0 banned legacy hexes.
 *  - #25: Opt-in Wait-Lab presets (?lab=latency, ?lab=stale-dom, ?lab=retry-once) with real
 *         HTTP 429 retry recovery, controlled stale-DOM detachment, deterministic timing bounds,
 *         Caliber v2.1 neutral pill banner (#162033/#F8FAFC, 6dp #F59E0B dot, #64748B border,
 *         48px reset control), and clean reset back to default fast path.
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

function attachErrorCollectors(page, options = {}) {
  const allowRetryOnce429 = Boolean(options.allowRetryOnce429);
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const text = msg.text();
      if (allowRetryOnce429 && text.includes("status of 429")) {
        return;
      }
      consoleErrors.push(text);
    }
  });
  page.on("pageerror", (err) => {
    pageErrors.push(String(err));
  });
  page.on("response", (res) => {
    const url = res.url();
    if (res.status() >= 400 && !url.includes("/__benchmark/probe")) {
      if (allowRetryOnce429 && res.status() === 429 && url.includes("/__lab/retry-once")) {
        return;
      }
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

const BANNED_HEXES = [
  "06080D", "10141C", "161C28", "F2F7FF", "FF3B4D", "2F7DFF", "61D4FF", "1B5FD6",
  "0A6FBF", "0060A8", "006EC0", "0162AB", "00E5FF", "474747", "484848", "083344",
  "06B6D4", "0B1220", "07111F", "102A31", "00263F", "AF0505", "FFB547", "FFC46B",
  "7FD8C4", "4CC2FF", "8CC8FF", "7CC4FA", "F5FDFF", "DFF5F4", "0EA5E9", "14B8A6",
  "E11D48", "0284C7", "0D9488", "0F766E", "DC2626", "7DD3FC", "FCA5A5", "F87171",
  "FEF2F2", "FECACA", "526378"
];

async function installMotionObserver(context) {
  await context.addInitScript(() => {
    window.__motionEvents = [];
    document.addEventListener("animationstart", (ev) => {
      const el = ev.target;
      if (!el || el.nodeType !== 1) return;
      const st = getComputedStyle(el);
      window.__motionEvents.push({
        id: el.id || "",
        className: typeof el.className === "string" ? el.className : "",
        animationName: ev.animationName,
        animationDuration: parseFloat(st.animationDuration),
        confirmPulseAttr: el.getAttribute("data-confirm-pulse"),
        opticalSwapAttr: el.getAttribute("data-optical-swap")
      });
    }, true);
  });
}

async function assertActivePressScale(page, selector, expectedScale, label) {
  const box = await page.locator(selector).boundingBox();
  assert.ok(box, `${label}: missing bounding box for ${selector}`);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  try {
    // Wait for active transition (140ms) to settle while pointer is held down.
    await page.waitForTimeout(180);
    const transform = await page.evaluate((sel) => getComputedStyle(document.querySelector(sel)).transform, selector);
    if (expectedScale === null) {
      assert.strictEqual(transform, "none", `${label}: reduced-motion :active transform must be none (got ${transform})`);
    } else {
      const m = transform.match(/^matrix\(\s*([\d.-]+)\s*,\s*0\s*,\s*0\s*,\s*([\d.-]+)\s*,\s*0\s*,\s*0\s*\)$/);
      assert.ok(m, `${label}: expected scale(${expectedScale}) matrix on :active, got ${transform}`);
      assert.ok(
        Math.abs(Number(m[1]) - expectedScale) < 0.015 && Math.abs(Number(m[2]) - expectedScale) < 0.015,
        `${label}: expected :active scale ${expectedScale}, got ${transform}`
      );
    }
  } finally {
    await page.mouse.up();
  }
}

async function installClsObserver(context) {
  await context.addInitScript(() => {
    window.__clsValue = 0;
    window.__clsEntries = [];
    if (typeof PerformanceObserver === "function") {
      try {
        const obs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (!entry.hadRecentInput) {
              window.__clsValue += entry.value;
              window.__clsEntries.push({ value: entry.value, startTime: entry.startTime });
            }
          }
        });
        obs.observe({ type: "layout-shift", buffered: true });
      } catch {
        // Ignore unsupported entry types
      }
    }
  });
}

async function assertClsWithinBudget(page, label, maxCls = 0.01) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const { cls, entries } = await page.evaluate(() => ({
    cls: Number((window.__clsValue || 0).toFixed(6)),
    entries: window.__clsEntries || []
  }));
  assert.ok(
    cls <= maxCls,
    `${label}: CLS ${cls} exceeded budget ${maxCls} (entries=${JSON.stringify(entries)})`
  );
}

async function assertZeroBannedHexes(page, label) {
  const hits = await page.evaluate((bannedHexes) => {
    const bannedRgb = new Set(
      bannedHexes.map((h) => `${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)}`)
    );
    const hexRegex = new RegExp(`(?:#|%23)(?:${bannedHexes.join("|")})(?:[0-9a-f]{2})?(?![0-9a-f])`, "gi");
    const violations = [];

    for (const sheet of [...document.styleSheets]) {
      let rules;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      const walk = (ruleList) => {
        for (const rule of [...ruleList]) {
          const text = rule.cssText || "";
          const m = text.match(hexRegex);
          if (m) {
            violations.push(`cssText:${m.join(",")}`);
          }
          if (rule.cssRules) {
            walk(rule.cssRules);
          }
        }
      };
      walk(rules);
    }

    const props = ["color", "backgroundColor", "borderTopColor", "borderRightColor", "borderBottomColor", "borderLeftColor", "outlineColor"];
    const rgbRe = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i;
    for (const el of document.querySelectorAll("*")) {
      const st = getComputedStyle(el);
      for (const prop of props) {
        const val = st[prop];
        if (!val) continue;
        const m = val.match(rgbRe);
        if (m) {
          const key = `${m[1]},${m[2]},${m[3]}`;
          if (bannedRgb.has(key)) {
            violations.push(`dom:${el.tagName}#${el.id}.${el.className}:${prop}=${val}`);
          }
        }
      }
    }
    return violations;
  }, BANNED_HEXES);

  assert.deepStrictEqual(hits, [], `${label}: banned Caliber legacy hex/rgb detected: ${JSON.stringify(hits)}`);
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
    await installClsObserver(context);
    await installMotionObserver(context);
    const page = await context.newPage();
    const collector = attachErrorCollectors(page);

    try {
      await page.goto(baseUrl, { waitUntil: "networkidle" });
      await assertZeroBannedHexes(page, `${cfg.name} login`);

      // Caliber v2.1 UI physics token + live :active scale(0.97) check
      const physicsTokens = await page.evaluate(() => {
        const st = getComputedStyle(document.documentElement);
        return {
          confirmPulse: st.getPropertyValue("--caliber-dur-confirm-pulse").trim(),
          opticalSwap: st.getPropertyValue("--caliber-dur-optical-swap").trim(),
          activePressScale: st.getPropertyValue("--caliber-active-press-scale").trim()
        };
      });
      assert.strictEqual(physicsTokens.confirmPulse, "220ms", `${cfg.name}: ConfirmPulse token must be 220ms`);
      assert.strictEqual(physicsTokens.opticalSwap, "180ms", `${cfg.name}: OpticalIconSwap token must be 180ms`);
      assert.strictEqual(physicsTokens.activePressScale, "0.97", `${cfg.name}: active_press_scale token must be 0.97`);
      await assertActivePressScale(page, "#login-btn", 0.97, `${cfg.name} primary-btn :active`);

      // OpticalIconSwap 180ms check via deterministic animationstart observer (no post-click timer race)
      await page.evaluate(() => { window.__motionEvents.length = 0; });
      await page.click("#theme-toggle-login");
      await page.waitForFunction(
        () => window.__motionEvents.some((e) => e.animationName === "caliber-optical-icon-swap"),
        { timeout: 3000 }
      );
      const opticalEvent = await page.evaluate(() =>
        window.__motionEvents.find((e) => e.animationName === "caliber-optical-icon-swap")
      );
      assert.strictEqual(opticalEvent.opticalSwapAttr, "active", `${cfg.name}: theme toggle must activate OpticalIconSwap`);
      assert.strictEqual(opticalEvent.animationDuration, 0.18, `${cfg.name}: OpticalIconSwap duration must be 180ms`);
      // Restore initial colorScheme mode and clear explicit override
      await page.click("#theme-toggle-login");
      await page.evaluate(() => localStorage.removeItem("automatest_theme"));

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

      // Add item -> ConfirmPulse 220ms (via deterministic animationstart observer) + visible live feedback -> Cart view checks
      await page.evaluate(() => { window.__motionEvents.length = 0; });
      await page.click("#add-mechanical-keyboard");
      await page.waitForFunction(
        () => window.__motionEvents.some((e) => e.id === "add-mechanical-keyboard" && e.animationName === "caliber-confirm-pulse"),
        { timeout: 3000 }
      );
      const addPulse = await page.evaluate(() => {
        const btnEv = window.__motionEvents.find((e) => e.id === "add-mechanical-keyboard" && e.animationName === "caliber-confirm-pulse");
        const badgeEv = window.__motionEvents.find((e) => e.id === "cart-badge" && e.animationName === "caliber-confirm-pulse");
        const live = document.getElementById("shop-live-status");
        return {
          btnEv,
          badgeEv,
          liveText: (live ? live.textContent : "").trim()
        };
      });
      assert.ok(addPulse.btnEv, `${cfg.name}: Add-to-Cart must trigger caliber-confirm-pulse`);
      assert.strictEqual(addPulse.btnEv.confirmPulseAttr, "active", `${cfg.name}: Add-to-Cart must activate ConfirmPulse`);
      assert.strictEqual(addPulse.btnEv.animationDuration, 0.22, `${cfg.name}: Add-to-Cart ConfirmPulse duration must be 220ms`);
      assert.ok(addPulse.badgeEv && addPulse.badgeEv.confirmPulseAttr === "active", `${cfg.name}: Cart badge must pulse on Add-to-Cart`);
      assert.ok(addPulse.liveText.includes("Automatest Tactile Mechanical Keyboard"), `${cfg.name}: polite live status must announce added item`);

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

      await assertClsWithinBudget(page, `Caliber UX [${cfg.name}]`, 0.01);
      await assertZeroBannedHexes(page, `${cfg.name} authenticated`);
      collector.assertClean(`Caliber UX [${cfg.name}]`);
    } finally {
      await context.close();
    }
  }

  // FrequencyZeroGate: prefers-reduced-motion: reduce -> zero-duration transitions & animations + CLS <= 0.01
  const reducedCtx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: "dark",
    reducedMotion: "reduce"
  });
  await installClsObserver(reducedCtx);
  const reducedPage = await reducedCtx.newPage();
  const reducedCollector = attachErrorCollectors(reducedPage);
  try {
    await reducedPage.goto(baseUrl, { waitUntil: "networkidle" });
    await assertZeroBannedHexes(reducedPage, "reduced-motion login");
    await assertActivePressScale(reducedPage, "#login-btn", null, "reduced-motion primary-btn :active");
    await reducedPage.click("#theme-toggle-login");
    const reducedSwap = await reducedPage.evaluate(() => {
      const icon = document.querySelector("#theme-toggle-login .theme-toggle-icon");
      const sun = document.querySelector("#theme-toggle-login .theme-icon-sun");
      return {
        iconAnim: getComputedStyle(icon).animationDuration,
        sunTrans: getComputedStyle(sun).transitionDuration
      };
    });
    assert.strictEqual(parseFloat(reducedSwap.iconAnim), 0, `FrequencyZeroGate: OpticalIconSwap animationDuration must be 0s (got ${reducedSwap.iconAnim})`);
    assert.strictEqual(parseFloat(reducedSwap.sunTrans), 0, `FrequencyZeroGate: theme icon transitionDuration must be 0s (got ${reducedSwap.sunTrans})`);
    await reducedPage.click("#theme-toggle-login");

    await loginAs(reducedPage, DEMO_STUDENT_EMAIL, DEMO_STUDENT_PASS);
    await reducedPage.click("#add-mechanical-keyboard");
    const reducedAddDur = await reducedPage.evaluate(() => getComputedStyle(document.getElementById("add-mechanical-keyboard")).animationDuration);
    assert.strictEqual(parseFloat(reducedAddDur), 0, `FrequencyZeroGate: Add-to-Cart ConfirmPulse must be 0s under reduced motion (got ${reducedAddDur})`);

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
    await assertClsWithinBudget(reducedPage, "FrequencyZeroGate reduced-motion", 0.01);
    reducedCollector.assertClean("FrequencyZeroGate reduced-motion");
  } finally {
    await reducedCtx.close();
  }

  console.log("PASS [Suite 1 / #17 & #24]: Caliber v2.1 UX + UI Physics (ConfirmPulse 220ms, OpticalIconSwap 180ms, 0.97 press, CLS <= 0.01, 0 banned hexes, FrequencyZeroGate)");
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
    "/lab.js",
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
      ".order-row-id", ".order-row-meta", ".order-row-status", ".order-row-total",
      ".lab-banner-title", ".lab-live-status", ".lab-reset-btn"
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
      ".add-to-cart-btn", ".qty-btn", ".remove-btn", ".danger-outline-btn", ".lab-reset-btn"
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
  const expectedPath = expectedTheme === "dark" ? "/automatest-lockup-dark.svg" : "/automatest-lockup-light.svg";
  await page.waitForFunction(
    ({ scope, suffix }) => {
      const root = document.querySelector(scope);
      const img = root ? root.querySelector('picture[data-dual-lockup="true"] img') : null;
      return Boolean(img && img.complete && img.naturalWidth > 0 && (img.currentSrc || img.src).endsWith(suffix));
    },
    { scope: scopeSelector, suffix: expectedPath },
    { timeout: 5000 }
  );

  const state = await page.evaluate((scope) => {
    const root = document.querySelector(scope);
    const picture = root.querySelector('picture[data-dual-lockup="true"]');
    const darkSource = picture.querySelector(".brand-lockup-dark-source");
    const lightSource = picture.querySelector(".brand-lockup-light-source");
    const img = picture.querySelector("img");
    const rect = img.getBoundingClientRect();
    return {
      hasPicture: Boolean(picture),
      darkSrcset: darkSource ? darkSource.getAttribute("srcset") : null,
      lightSrcset: lightSource ? lightSource.getAttribute("srcset") : null,
      currentSrc: img.currentSrc || img.src,
      naturalWidth: img.naturalWidth,
      width: rect.width,
      height: rect.height,
      geometry: picture.getAttribute("data-geometry")
    };
  }, scopeSelector);

  assert.ok(state.hasPicture, `${label}: expected Zero-CLS <picture> dual-theme lockup`);
  assert.strictEqual(state.geometry, "caliber-v1", `${label}: <picture> must declare caliber-v1 geometry`);
  assert.strictEqual(state.lightSrcset, "/automatest-lockup-light.svg", `${label}: light source srcset mismatch`);
  assert.strictEqual(state.darkSrcset, "/automatest-lockup-dark.svg", `${label}: dark source srcset mismatch`);
  assert.ok(state.currentSrc.endsWith(expectedPath), `${label}: expected ${expectedPath}, got ${state.currentSrc}`);
  assert.ok(state.naturalWidth > 0 && state.width > 0 && state.height > 0, `${label}: lockup image must have non-zero dimensions (${JSON.stringify(state)})`);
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

async function assertLabBannerCaliberContract(page, expectedTheme, expectedPresetLabel, contextLabel) {
  const info = await page.evaluate(() => {
    const banner = document.querySelector('[data-testid="lab-banner"]');
    const dot = document.querySelector('[data-testid="lab-warn-dot"]');
    const resetBtn = document.querySelector('[data-testid="lab-reset-btn"]');
    const modeLabel = document.querySelector('[data-testid="lab-mode-label"]');
    const bSt = getComputedStyle(banner);
    const dSt = getComputedStyle(dot);
    const rRect = resetBtn.getBoundingClientRect();
    return {
      hidden: banner.classList.contains("hidden"),
      bannerBg: bSt.backgroundColor,
      bannerBorder: bSt.borderTopColor,
      dotBg: dSt.backgroundColor,
      dotW: parseFloat(dSt.width),
      dotH: parseFloat(dSt.height),
      resetW: rRect.width,
      resetH: rRect.height,
      labelText: (modeLabel.textContent || "").trim()
    };
  });

  assert.strictEqual(info.hidden, false, `${contextLabel}: lab banner must be visible`);
  assert.strictEqual(
    info.bannerBg,
    expectedTheme === "dark" ? "rgb(22, 32, 51)" : "rgb(248, 250, 252)",
    `${contextLabel}: lab banner must use #162033 (dark) or #F8FAFC (light), got ${info.bannerBg}`
  );
  assert.strictEqual(info.bannerBorder, "rgb(100, 116, 139)", `${contextLabel}: lab banner border must be #64748B`);
  assert.strictEqual(info.dotBg, "rgb(245, 158, 11)", `${contextLabel}: warn dot must be #F59E0B`);
  assert.strictEqual(info.dotW, 6, `${contextLabel}: warn dot width must be 6px`);
  assert.strictEqual(info.dotH, 6, `${contextLabel}: warn dot height must be 6px`);
  assert.ok(info.resetW >= 48 && info.resetH >= 48, `${contextLabel}: reset control must be >= 48x48px (got ${info.resetW}x${info.resetH})`);
  assert.ok(info.labelText.includes(expectedPresetLabel), `${contextLabel}: banner label mismatch (${info.labelText})`);
  await auditComputedWcagContrast(page, expectedTheme, `${contextLabel}-lab-banner`);
}

async function runWaitLabSuite(browser, baseUrl) {
  // 0. Default fast path: lab mode strictly disabled, banner hidden, zero overhead, CLS <= 0.01
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
    await installClsObserver(ctx);
    const page = await ctx.newPage();
    const collector = attachErrorCollectors(page);
    try {
      const t0 = Date.now();
      await page.goto(baseUrl, { waitUntil: "networkidle" });
      await loginAs(page, DEMO_STUDENT_EMAIL, DEMO_STUDENT_PASS);
      await page.click("#add-mechanical-keyboard");
      await page.click("#nav-cart");
      await page.click("#place-order-btn");
      await page.waitForSelector("#order-confirmation:not(.hidden)");
      const fastElapsed = Date.now() - t0;
      const labState = await page.evaluate(() => ({
        mode: document.documentElement.dataset.labMode ?? null,
        bannerHidden: document.querySelector('[data-testid="lab-banner"]').classList.contains("hidden"),
        stored: localStorage.getItem("automatest_lab_mode")
      }));
      assert.strictEqual(labState.mode, null, "Default fast path must leave data-lab-mode unset");
      assert.strictEqual(labState.bannerHidden, true, "Default fast path must keep lab banner hidden");
      assert.strictEqual(labState.stored, null, "Default fast path must not write automatest_lab_mode");
      assert.ok(fastElapsed < 3000, `Default fast path regression (${fastElapsed}ms)`);
      await assertClsWithinBudget(page, "Wait-Lab default fast path", 0.01);
      collector.assertClean("Wait-Lab default fast path");
    } finally {
      await ctx.close();
    }
  }

  // 1. ?lab=latency: deterministic 350ms async bounds, Light & Dark Caliber banner audit, receipt recovery & clean reset
  {
    for (const colorScheme of ["dark", "light"]) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme });
      await installClsObserver(ctx);
      const page = await ctx.newPage();
      const collector = attachErrorCollectors(page);
      try {
        await page.goto(`${baseUrl}/?lab=latency`, { waitUntil: "networkidle" });
        await assertLabBannerCaliberContract(page, colorScheme, "Latency", `latency-${colorScheme}`);
        await loginAs(page, DEMO_STUDENT_EMAIL, DEMO_STUDENT_PASS);
        await page.waitForFunction(() => document.documentElement.dataset.labState === "ready", { timeout: 5000 });

        // Add-to-Cart delayed deterministically (~350ms)
        const tAdd = Date.now();
        await page.click("#add-mechanical-keyboard");
        await page.waitForFunction(() => document.getElementById("cart-badge").textContent.trim() === "1", { timeout: 5000 });
        const addElapsed = Date.now() - tAdd;
        assert.ok(addElapsed >= 280 && addElapsed < 5000, `latency-${colorScheme}: Add-to-Cart delay out of bounds (${addElapsed}ms)`);
        const liveAfterAdd = (await page.textContent('[data-testid="lab-live-status"]')).trim();
        assert.ok(liveAfterAdd.includes("350ms"), `latency-${colorScheme}: live status must announce latency completion (${liveAfterAdd})`);

        await page.click("#nav-cart");
        await page.waitForFunction(() => document.documentElement.dataset.labState === "ready", { timeout: 5000 });

        // Confirm Order delayed deterministically (~350ms) -> clean receipt
        const tOrder = Date.now();
        await page.click("#place-order-btn");
        await page.waitForSelector("#order-confirmation:not(.hidden)", { timeout: 5000 });
        const orderElapsed = Date.now() - tOrder;
        assert.ok(orderElapsed >= 280 && orderElapsed < 5000, `latency-${colorScheme}: Confirm Order delay out of bounds (${orderElapsed}ms)`);
        assert.match((await page.textContent("#order-id")).trim(), /^ORD-[A-Z2-9]{8}$/);
        assert.strictEqual((await page.textContent("#order-total")).trim(), "$149.00");

        // Reload preserves localStorage lab mode until explicit reset
        await page.reload({ waitUntil: "networkidle" });
        assert.strictEqual(await page.evaluate(() => localStorage.getItem("automatest_lab_mode")), "latency");
        assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.labMode), "latency");

        // 48px dismiss/reset control cleanly disables lab mode, strips ?lab=, and never injects #lab-retry-alert
        await page.click('[data-testid="lab-reset-btn"]');
        const afterReset = await page.evaluate(() => ({
          mode: document.documentElement.dataset.labMode ?? null,
          stored: localStorage.getItem("automatest_lab_mode"),
          search: window.location.search,
          bannerHidden: document.querySelector('[data-testid="lab-banner"]').classList.contains("hidden"),
          hasRetryAlert: Boolean(document.getElementById("lab-retry-alert"))
        }));
        assert.strictEqual(afterReset.mode, null, `latency-${colorScheme}: reset must clear data-lab-mode`);
        assert.strictEqual(afterReset.stored, null, `latency-${colorScheme}: reset must clear automatest_lab_mode`);
        assert.ok(!afterReset.search.includes("lab="), `latency-${colorScheme}: reset must strip ?lab= query param`);
        assert.strictEqual(afterReset.bannerHidden, true, `latency-${colorScheme}: reset must hide lab banner`);
        assert.strictEqual(afterReset.hasRetryAlert, false, `latency-${colorScheme}: reset must not inject #lab-retry-alert`);

        await page.reload({ waitUntil: "networkidle" });
        assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.labMode ?? null), null);
        await assertClsWithinBudget(page, `Wait-Lab latency-${colorScheme}`, 0.01);
        collector.assertClean(`Wait-Lab latency-${colorScheme}`);
      } finally {
        await ctx.close();
      }
    }
  }

  // 1b. ?lab=off query reset & 375px mobile Wait-Lab banner overflow check
  {
    const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, colorScheme: "dark" });
    await installClsObserver(ctx);
    const page = await ctx.newPage();
    const collector = attachErrorCollectors(page);
    try {
      await page.goto(`${baseUrl}/?lab=latency`, { waitUntil: "networkidle" });
      await assertLabBannerCaliberContract(page, "dark", "Latency", "mobile-375-latency");
      await assertNoHorizontalOverflow(page, "mobile-375-latency login");
      await loginAs(page, DEMO_STUDENT_EMAIL, DEMO_STUDENT_PASS);
      await page.waitForFunction(() => document.documentElement.dataset.labState === "ready", { timeout: 5000 });
      await assertNoHorizontalOverflow(page, "mobile-375-latency catalog");
      assert.strictEqual(await page.evaluate(() => localStorage.getItem("automatest_lab_mode")), "latency");

      // ?lab=off cleanly disables persisted Wait-Lab mode
      await page.goto(`${baseUrl}/?lab=off`, { waitUntil: "networkidle" });
      const offState = await page.evaluate(() => ({
        mode: document.documentElement.dataset.labMode ?? null,
        stored: localStorage.getItem("automatest_lab_mode"),
        bannerHidden: document.querySelector('[data-testid="lab-banner"]').classList.contains("hidden")
      }));
      assert.strictEqual(offState.mode, null, "?lab=off must leave data-lab-mode unset");
      assert.strictEqual(offState.stored, null, "?lab=off must clear automatest_lab_mode");
      assert.strictEqual(offState.bannerHidden, true, "?lab=off must keep lab banner hidden");
      await assertClsWithinBudget(page, "Wait-Lab mobile-375 + ?lab=off", 0.01);
      collector.assertClean("Wait-Lab mobile-375 + ?lab=off");
    } finally {
      await ctx.close();
    }
  }

  // 2. ?lab=stale-dom: deterministic DOM node replacement detaches old ElementHandle + preserves focus + recovers to receipt
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
    await installClsObserver(ctx);
    const page = await ctx.newPage();
    const collector = attachErrorCollectors(page);
    try {
      await page.goto(`${baseUrl}/?lab=stale-dom`, { waitUntil: "networkidle" });
      await assertLabBannerCaliberContract(page, "dark", "Stale DOM", "stale-dom");

      // Invalid login must NOT mutate hidden #product-grid or increment data-lab-dom-generation
      await page.fill("#username", DEMO_STUDENT_EMAIL);
      await page.fill("#password", "WrongPass!");
      await page.click("#login-btn");
      await page.waitForSelector("#login-error:not(.hidden)");
      await page.waitForTimeout(240);
      assert.strictEqual(
        await page.evaluate(() => document.documentElement.dataset.labDomGeneration),
        "0",
        "stale-dom: invalid login must not bump data-lab-dom-generation"
      );

      await loginAs(page, DEMO_STUDENT_EMAIL, DEMO_STUDENT_PASS);
      await page.waitForFunction(
        () => Number(document.documentElement.dataset.labDomGeneration || "0") >= 1 && document.documentElement.dataset.labState === "ready",
        { timeout: 5000 }
      );

      // Atomically trigger nav-products refresh, focus button, and capture pre-refresh handle in one evaluateHandle (zero race!)
      const preGen = await page.evaluate(() => Number(document.documentElement.dataset.labDomGeneration || "0"));
      const staleBtnHandle = await page.evaluateHandle(() => {
        document.getElementById("nav-products").click();
        const btn = document.getElementById("add-mechanical-keyboard");
        btn.focus();
        return btn;
      });
      await page.waitForFunction(
        (prev) => Number(document.documentElement.dataset.labDomGeneration || "0") > prev && document.documentElement.dataset.labState === "ready",
        preGen,
        { timeout: 5000 }
      );

      // Prove genuine stale-DOM detachment on captured handle AND WCAG 2.4.3 focus restoration on fresh button
      const oldConnected = await staleBtnHandle.evaluate((el) => el.isConnected);
      assert.strictEqual(oldConnected, false, "stale-dom: original button ElementHandle must be detached after DOM refresh");
      await staleBtnHandle.dispose();
      const restoredFocusId = await page.evaluate(() => document.activeElement && document.activeElement.id);
      assert.strictEqual(restoredFocusId, "add-mechanical-keyboard", "stale-dom: focus must restore to fresh #add-mechanical-keyboard after DOM refresh");

      // Re-locate fresh button and verify event delegation + full checkout still works cleanly
      await page.click("#add-mechanical-keyboard");
      assert.strictEqual((await page.textContent("#cart-badge")).trim(), "1");
      const catalogGen = await page.evaluate(() => Number(document.documentElement.dataset.labDomGeneration || "0"));

      await page.click("#nav-cart");
      await page.waitForFunction(
        (prevGen) => Number(document.documentElement.dataset.labDomGeneration || "0") > prevGen && document.documentElement.dataset.labState === "ready",
        catalogGen,
        { timeout: 5000 }
      );
      const cartItemGen = await page.getAttribute('[data-testid="cart-item-mechanical-keyboard"]', "data-lab-generation");
      assert.ok(Number(cartItemGen) > catalogGen, "stale-dom: cart item must carry incremented data-lab-generation");

      await page.click("#place-order-btn");
      await page.waitForSelector("#order-confirmation:not(.hidden)", { timeout: 5000 });
      assert.match((await page.textContent("#order-id")).trim(), /^ORD-[A-Z2-9]{8}$/);
      assert.strictEqual((await page.textContent("#order-total")).trim(), "$149.00");
      const liveText = (await page.textContent('[data-testid="lab-live-status"]')).trim();
      assert.ok(liveText.includes("DOM refreshed"), `stale-dom: live status must announce DOM refresh (${liveText})`);

      await assertClsWithinBudget(page, "Wait-Lab stale-dom", 0.01);
      await page.click('[data-testid="lab-reset-btn"]');
      const staleReset = await page.evaluate(() => ({
        mode: document.documentElement.dataset.labMode ?? null,
        stored: localStorage.getItem("automatest_lab_mode"),
        bannerHidden: document.querySelector('[data-testid="lab-banner"]').classList.contains("hidden"),
        hasRetryAlert: Boolean(document.getElementById("lab-retry-alert"))
      }));
      assert.strictEqual(staleReset.mode, null, "stale-dom: reset must clear data-lab-mode");
      assert.strictEqual(staleReset.stored, null, "stale-dom: reset must clear automatest_lab_mode");
      assert.strictEqual(staleReset.bannerHidden, true, "stale-dom: reset must hide banner");
      assert.strictEqual(staleReset.hasRetryAlert, false, "stale-dom: reset must not inject #lab-retry-alert");
      collector.assertClean("Wait-Lab stale-dom");
    } finally {
      await ctx.close();
    }
  }

  // 3. ?lab=retry-once: real HTTP 429 on 1st checkout click -> accessible alert + WCAG audit -> HTTP 200 on retry -> receipt -> 2nd order cycle -> reset
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
    await installClsObserver(ctx);
    const page = await ctx.newPage();
    const collector = attachErrorCollectors(page, { allowRetryOnce429: true });
    const retryResponses = [];
    page.on("response", (res) => {
      if (res.url().includes("/__lab/retry-once")) {
        retryResponses.push({
          status: res.status(),
          retryAfter: res.headers()["retry-after"] || null
        });
      }
    });
    try {
      await page.goto(`${baseUrl}/?lab=retry-once`, { waitUntil: "networkidle" });
      await assertLabBannerCaliberContract(page, "dark", "429 Retry-Once", "retry-once");
      await loginAs(page, DEMO_STUDENT_EMAIL, DEMO_STUDENT_PASS);
      await page.click("#add-mechanical-keyboard");
      await page.click("#nav-cart");

      // Attempt 1 -> real HTTP 429 with Retry-After: 1
      await page.click("#place-order-btn");
      await page.waitForSelector('[data-testid="lab-retry-alert"]:not(.hidden)', { timeout: 5000 });
      await auditComputedWcagContrast(page, "dark", "retry-once-429-alert-visible");
      const firstAttempt = await page.evaluate(() => ({
        state: document.documentElement.dataset.labState,
        httpStatus: document.documentElement.dataset.labHttpStatus,
        alertText: document.querySelector('[data-testid="lab-retry-alert"]').textContent.trim(),
        confirmHidden: document.getElementById("order-confirmation").classList.contains("hidden"),
        liveText: document.querySelector('[data-testid="lab-live-status"]').textContent.trim()
      }));
      assert.strictEqual(firstAttempt.state, "retry-required", "retry-once #1 must enter retry-required state");
      assert.strictEqual(firstAttempt.httpStatus, "429", "retry-once #1 must record HTTP 429");
      assert.ok(firstAttempt.alertText.includes("429"), `retry-once #1 alert must mention 429 (${firstAttempt.alertText})`);
      assert.strictEqual(firstAttempt.confirmHidden, true, "retry-once #1 must not confirm order yet");
      assert.ok(firstAttempt.liveText.includes("429"), `retry-once #1 live status must mention 429 (${firstAttempt.liveText})`);

      // Attempt 2 -> real HTTP 200 -> alert cleared -> clean receipt confirmation
      await page.click("#place-order-btn");
      await page.waitForSelector("#order-confirmation:not(.hidden)", { timeout: 5000 });
      assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.labHttpStatus), "200");
      assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.labState), "ready");
      assert.strictEqual(await page.evaluate(() => document.querySelector('[data-testid="lab-retry-alert"]').classList.contains("hidden")), true);
      assert.match((await page.textContent("#order-id")).trim(), /^ORD-[A-Z2-9]{8}$/);
      assert.strictEqual((await page.textContent("#order-total")).trim(), "$149.00");

      // Second independent order cycle must also hit 429 once then recover on 200 (session rotation)
      await page.click("#nav-products");
      await page.click("#add-wireless-mouse");
      await page.click("#nav-cart");
      await page.click("#place-order-btn");
      await page.waitForSelector('[data-testid="lab-retry-alert"]:not(.hidden)', { timeout: 5000 });
      await page.click("#place-order-btn");
      await page.waitForSelector("#order-confirmation:not(.hidden)", { timeout: 5000 });
      assert.strictEqual((await page.textContent("#order-total")).trim(), "$89.00");
      assert.deepStrictEqual(
        retryResponses,
        [
          { status: 429, retryAfter: "1" },
          { status: 200, retryAfter: null },
          { status: 429, retryAfter: "1" },
          { status: 200, retryAfter: null }
        ],
        `retry-once must observe 429->200 across both order cycles (got ${JSON.stringify(retryResponses)})`
      );

      // Clean reset restores instant 1-click checkout without HTTP 429
      await assertClsWithinBudget(page, "Wait-Lab retry-once", 0.01);
      await page.click('[data-testid="lab-reset-btn"]');
      assert.strictEqual(await page.evaluate(() => document.documentElement.dataset.labMode ?? null), null);
      assert.strictEqual(await page.evaluate(() => localStorage.getItem("automatest_lab_mode")), null);
      assert.strictEqual(await page.evaluate(() => document.querySelector('[data-testid="lab-banner"]').classList.contains("hidden")), true);
      await page.click("#nav-products");
      await page.click("#add-desk-mat");
      await page.click("#nav-cart");
      await page.click("#place-order-btn");
      await page.waitForSelector("#order-confirmation:not(.hidden)", { timeout: 5000 });
      assert.strictEqual((await page.textContent("#order-total")).trim(), "$39.00");
      assert.strictEqual(retryResponses.length, 4, "Reset retry-once mode must not call /__lab/retry-once again");
      collector.assertClean("Wait-Lab retry-once");
    } finally {
      await ctx.close();
    }
  }

  console.log("PASS [Suite 6 / #25]: Opt-In Wait-Lab Presets (fast default, ?lab=latency, ?lab=stale-dom, ?lab=retry-once HTTP 429, Caliber v2.1 banner, CLS <= 0.01 & Clean Reset)");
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
    await runWaitLabSuite(browser, baseUrl);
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
