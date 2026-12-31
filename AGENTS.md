# AGENTS.md

L0 contract for AI agents working in `AutomatestHQ/automatest-shop-demo`.
See also [README.md](README.md), [llms.txt](llms.txt), and [Automatest Docs Portal](https://docs.automatest.org/).

## Architecture

- Zero runtime dependencies; Java 25 (`maven.compiler.release=25`), Apache Maven `3.9.9+`, JUnit Jupiter (`test` scope only).
- Entry point: `org.automatest.shop.ShopDemoServer` using `com.sun.net.httpserver.HttpServer` + virtual threads, bound to `0.0.0.0:<port>`.
- Port precedence: `-Dport=<N>` (JVM prop or CLI arg) > `PORT` env var > `--port <N>` / `--port=<N>` > `8080`.
- Static assets live under `src/main/resources/static/` and are served from the classpath.
- Every response sets `Cache-Control: no-store`, `Content-Security-Policy` (strict `'self'`, no `'unsafe-inline'`/`'unsafe-eval'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()`.
- Container (`Dockerfile`): digest-pinned multi-stage `eclipse-temurin:25-{jdk,jre}-alpine`, runs as UID/GID `10001:10001`, read-only JAR (`0440`), `HEALTHCHECK` on `/health`.

## Hard Invariants (Checked in CI)

- Do **not** modify `src/main/resources/static/app.js` (CI enforces `git diff --exit-code refs/tags/v1.0.0 -- src/main/resources/static/app.js`).
- Keep git tags `v1.0.0` and `v1.1.0` immutable.
- Keep all frozen HTML/JS DOM IDs, `data-testid`s, `name`s, `for` labels, routes, copy strings, and `localStorage` keys intact.
- Do **not** introduce hyphenated brand tokens, retired font families, or banned hex/rgb palette values checked by `.github/workflows/ci.yml`.
- Benchmark profiles (`D1`–`D6`) stay OFF by default; invalid benchmark CLI/JVM/env flags exit with code `2`; active profile metadata must never appear in `/health`, `/healthz`, HTTP headers, or HTML.

## Verified HTTP Routes (`ShopDemoServer.java`)

- `GET /health`, `GET /healthz`, `GET /api/health` → `200 application/json; charset=utf-8`
  ```json
  {"status":"UP","app":"automatest-shop-demo","version":"1.0.0"}
  ```
- `GET /api/products` (optional `?category=all|peripherals|displays|ergonomics`) → `200 application/json; charset=utf-8` (`400` on invalid category)
- `GET /api/openapi.json` → `200 application/json; charset=utf-8` (OpenAPI 3.1.0 specification)
- `GET /`, `GET /index.html` → `200 text/html; charset=utf-8` (`400` on invalid `bench_*` or `lab` query params, `409` if server benchmark mode is locked)
- `GET /styles.css`, `GET /fonts/caliber-duo.css` → `text/css; charset=utf-8`
- `GET /app.js`, `GET /theme.js`, `GET /lab.js` → `application/javascript; charset=utf-8` (`theme.js` exposes `window.__automatestReset(options?)`; hydrating `{ storage }` writes `localStorage` and sets `reloadRequired: true` for frozen `app.js` repaint)
- `GET /favicon.ico`, `GET /favicon.svg`, `GET /automatest-lockup-light.svg`, `GET /automatest-lockup-dark.svg` → `image/svg+xml; charset=utf-8`
- `GET /fonts/CaliberDisplay-Bold.woff2`, `GET /fonts/CaliberDisplay-SemiBold.woff2`, `GET /fonts/CaliberText-Medium.woff2`, `GET /fonts/CaliberText-Regular.woff2` → `font/woff2`
- `GET /__benchmark/ready` → `{"ready":true,"stateEpoch":<n>}`
- `POST /__benchmark/reset` → `{"reset":true,"stateEpoch":<n>,"seq":0}` (non-POST returns `405` with `Allow: POST`)
- `GET /__benchmark/seed-state?preset=<name>` → `empty` | `student-cart` | `student-orders` | `engineer-empty` (`400` on unknown preset)
- `GET /__benchmark/probe`, `GET /__benchmark/runtime.js` → `404` when benchmark mode is disabled
- `POST /__lab/retry-once`, `POST /__lab/reset` → Wait-Lab opt-in endpoints (`409` when server benchmark mode is locked; non-POST returns `405` with `Allow: POST`)
- Unknown `GET`/`HEAD` path → `404`; non-`GET`/`HEAD` (except `POST /__benchmark/reset`, `POST /__lab/retry-once`, `POST /__lab/reset`) → `405` with `Allow: GET, HEAD`.

## Verified `localStorage` & `sessionStorage` Keys

| Key | Source | Value |
| --- | --- | --- |
| `automatest_user` | `app.js` | `{"email","name"}` (removed on `#logout-btn`) |
| `automatest_cart` | `app.js` | `[{"slug","title","price","qty"}]` (cleared on `#place-order-btn`) |
| `automatest_orders` | `app.js` | `[{"orderId","status","total","customerName","address","city","country","items","createdAt"}]` (cleared on `#clear-orders-btn`) |
| `automatest_theme` | `theme.js` | `"light"` or `"dark"` (defaults to `prefers-color-scheme`) |
| `automatest_lab_mode` | `lab.js` | `"latency"` \| `"stale-dom"` \| `"retry-once"` (`localStorage`, opt-in Wait-Lab) |
| `automatest_lab_session` | `lab.js` | Wait-Lab retry-once session token (`sessionStorage`, cleared on reset) |

## Verified Test Credentials (`app.js`)

- `student@automatest.org` / `Selenium2026!` → `#nav-user`: `Automatest Student`
- `engineer@automatest.org` / `PureWebDriver25!` → `#nav-user`: `QA Engineer`
- Invalid credentials keep `#login-view` visible and display `Invalid email or password. Please try again.` in `#login-error`.

## Verified DOM Selectors

Static (`src/main/resources/static/index.html`):

- Login: `#login-view` (`data-testid="login-view"`), `#login-form`, `#username` (`name="username"`, `data-testid="login-username"`), `#password` (`name="password"`, `data-testid="login-password"`), `#login-btn` (`data-testid="login-submit"`), `#login-error` (`data-testid="login-error"`, `role="alert"`), `#theme-toggle-login` (`data-testid="theme-toggle-login"`, `data-theme-toggle="true"`)
- Shell & Nav: `#app-shell` (`data-testid="app-shell"`), `#nav-user` (`data-testid="nav-user"`), `#nav-products` (`data-testid="nav-products"`), `#nav-cart` (`data-testid="nav-cart"`), `#cart-badge` (`data-testid="cart-count"`), `#nav-orders` (`data-testid="nav-orders"`), `#theme-toggle-nav` (`data-testid="theme-toggle-nav"`, `data-theme-toggle="true"`), `#logout-btn` (`data-testid="logout-btn"`)
- Catalog: `#products-section` (`data-testid="products-section"`), `#search-input` (`data-testid="search-input"`, `aria-label="Search gear"`), `#category-filter` (`data-testid="category-filter"`, `aria-label="Filter by category"`), `#product-grid` (`data-testid="product-grid"`)
- Cart & Checkout: `#cart-section` (`data-testid="cart-section"`), `#empty-cart-msg` (`data-testid="empty-cart-msg"`), `#cart-items` (`data-testid="cart-items"`), `#cart-total` (`data-testid="cart-total"`), `#shipping-panel`, `#full-name` (`name="fullName"`, `data-testid="shipping-name"`), `#street-address` (`name="streetAddress"`, `data-testid="shipping-address"`), `#city` (`name="city"`, `data-testid="shipping-city"`), `#country` (`name="country"`, `data-testid="shipping-country"`), `#place-order-btn` (`data-testid="place-order-btn"`)
- Confirmation: `#order-confirmation` (`data-testid="order-confirmation"`), `#confirmation-heading` (`data-testid="confirmation-heading"`), `#order-id` (`data-testid="order-id"`), `#order-status` (`data-testid="order-status"`), `#order-total` (`data-testid="order-total"`), `#view-orders-btn` (`data-testid="view-orders-btn"`)
- Orders: `#orders-section` (`data-testid="orders-section"`), `#no-orders-msg` (`data-testid="no-orders-msg"`), `#orders-list` (`data-testid="orders-list"`), `#clear-orders-btn` (`data-testid="clear-orders-btn"`)
- Global & Accessibility: `#skip-to-content` (`data-testid="skip-to-content"`), `#shop-live-status` (`data-testid="shop-live-status"`), `#keyboard-help-btn` (`data-testid="keyboard-help-btn"`), `#a11y-modal` (`data-testid="a11y-modal"`), `#a11y-modal-close` (`data-testid="a11y-modal-close"`). All course capstone locators are pinned in `locator-contract.json`.

Dynamic (`src/main/resources/static/app.js`):

- Product slugs (12): `mechanical-keyboard`, `wireless-mouse`, `4k-monitor`, `usb-c-dock`, `studio-mic`, `key-light`, `laptop-stand`, `webcam-4k`, `noise-headphones`, `desk-mat`, `monitor-arm`, `ergonomic-footrest`
- Product card: `#card-<slug>`, `data-testid="product-card-<slug>"`, `data-testid="title-<slug>"`, `data-testid="price-<slug>"`, `#add-<slug>`, `data-testid="add-to-cart-<slug>"`, `data-add-slug="<slug>"`
- Cart item: `.cart-item`, `data-testid="cart-item-<slug>"`, `data-testid="cart-title-<slug>"`, `data-testid="cart-qty-<slug>"`, `data-testid="qty-dec-<slug>"`, `data-testid="qty-inc-<slug>"`, `data-testid="remove-item-<slug>"`
- Order row: `.order-row`, `data-testid="order-row"`, `data-order-id="<orderId>"`, `.order-row-id` (`data-testid="order-row-id"`), `.order-row-status` (`data-testid="order-row-status"`), `.order-row-total` (`data-testid="order-row-total"`)

## Build, Test & CI Commands

From `.github/workflows/ci.yml`, `pom.xml`, `e2e/package.json`, and `Dockerfile`:

```bash
# Java build + unit tests + JAR packaging
mvn -B -ntp verify package

# CycloneDX SBOM generation (all scopes -> target/bom.json)
mvn -B -ntp -Psbom verify

# Brand & font hygiene checks
python3 -B -m unittest discover -s .github/scripts -p 'test_*.py' -v
python3 -B .github/scripts/verify_caliber_duo.py

# Playwright browser E2E (requires Chromium installed)
cd e2e && npm ci --no-audit --no-fund && npm run e2e

# Container build & run
docker build -t automatest-shop-demo . && docker run --rm -p 8080:8080 automatest-shop-demo
```
