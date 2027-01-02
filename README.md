> [!IMPORTANT]
> **FEATURE-FROZEN v1.0 - Course & Lab Demo Only (Maintenance-Only):** This repository is permanently feature-frozen for course and lab assignments (zero future enhancement epics; security and maintenance fixes only).
> **Live Demo Storefront:** [https://automatest-shop-demo.pages.dev](https://automatest-shop-demo.pages.dev) (serves the frozen `localStorage` storefront directly; immutable `v1.0.0` and `v1.1.0` JAR releases remain pinned for Selenium WebDriver and SHAFT labs).

<div align="center">

<p align="center">
  <a href="https://github.com/AutomatestHQ/automatest-shop-demo#gh-light-mode-only"><img src="assets/brand/automatest-lockup-light.svg#gh-light-mode-only" alt="Automatest" width="289" height="72"></a><a href="https://github.com/AutomatestHQ/automatest-shop-demo#gh-dark-mode-only"><img src="assets/brand/automatest-lockup-dark.svg#gh-dark-mode-only" alt="Automatest" width="289" height="72"></a>
</p>

<p align="center">
  <strong>Zero-dependency Java 25 demo shop.</strong><br>
  Instant-starting e-commerce SUT with client-side <code>localStorage</code> state and deterministic selectors for pure Selenium WebDriver and CI grids.
</p>

<p align="center">
  <a href="https://github.com/AutomatestHQ/automatest-shop-demo/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/AutomatestHQ/automatest-shop-demo/ci.yml?branch=main&style=flat-square&labelColor=0F172A&label=ci" alt="CI"></a>
  <a href="https://github.com/AutomatestHQ/automatest-shop-demo/releases/tag/v1.0.0"><img src="https://img.shields.io/badge/java-25%20%C2%B7%20Zero%20Deps-005596?style=flat-square&labelColor=0F172A" alt="Java 25 Zero Dependencies"></a>
  <a href="https://www.automatest.org/"><img src="https://img.shields.io/badge/design-Caliber%20v2.1-C4162A?style=flat-square&labelColor=0F172A" alt="Caliber v2.1"></a>
  <a href="https://www.automatest.org/"><img src="https://img.shields.io/badge/website-automatest.org-00335C?style=flat-square&labelColor=0F172A" alt="automatest.org"></a>
</p>

<p align="center">
  <a href="https://raw.githubusercontent.com/AutomatestHQ/.github/81038a2463cdfbf7af0df011f43d6778f7169019/profile/assets/heroes/automatest-shop-demo/hero-light.gif#gh-light-mode-only"><img src="https://raw.githubusercontent.com/AutomatestHQ/.github/81038a2463cdfbf7af0df011f43d6778f7169019/profile/assets/heroes/automatest-shop-demo/hero-light.gif#gh-light-mode-only" alt="Automatest Demo Shop live workflow demo" width="820" height="461"></a><a href="https://raw.githubusercontent.com/AutomatestHQ/.github/81038a2463cdfbf7af0df011f43d6778f7169019/profile/assets/heroes/automatest-shop-demo/hero-dark.gif#gh-dark-mode-only"><img src="https://raw.githubusercontent.com/AutomatestHQ/.github/81038a2463cdfbf7af0df011f43d6778f7169019/profile/assets/heroes/automatest-shop-demo/hero-dark.gif#gh-dark-mode-only" alt="Automatest Demo Shop live workflow demo" width="820" height="461"></a>
</p>

</div>

**For AI Agents:** [llms.txt](llms.txt) · [AGENTS.md](AGENTS.md) · [Automatest Docs Portal](https://docs.automatest.org/llms.txt)

## Quickstart

### Deterministic (1-liner)

Requires **Java 25+**. Open **http://localhost:8080** (health probe: **http://localhost:8080/health**):

```bash
curl -fL -o automatest-shop-demo.jar https://github.com/AutomatestHQ/automatest-shop-demo/releases/download/v1.0.0/automatest-shop-demo.jar && java -jar automatest-shop-demo.jar
```

<details>
<summary>Port options, Docker &amp; build from source</summary>

Port resolution priority on `0.0.0.0:<port>`: `-Dport=<N>` > `PORT` env var > `--port <N>` CLI flag > `8080`.

**Docker / Selenium Grid Compose** (service name `demo-app`, URL `http://demo-app:8080`):

```bash
docker build -t automatest-shop-demo . && docker run --rm -p 8080:8080 automatest-shop-demo
```

**Build from source** (JDK 25 + Apache Maven 3.9+):

```bash
mvn clean verify package && java -jar target/automatest-shop-demo.jar
```

</details>

### Agentic (1-liner)

```text
Inspect my Java version, download the v1.0.0 release JAR from https://github.com/AutomatestHQ/automatest-shop-demo, start it on port 8080 (or an available port), and verify GET /health returns status UP before shutting it down cleanly.
```

## Test Credentials

| Role | Email | Password | Display Badge (`#nav-user`) |
| --- | --- | --- | --- |
| Student | `student@automatest.org` | `Selenium2026!` | `Automatest Student` |
| QA Engineer | `engineer@automatest.org` | `PureWebDriver25!` | `QA Engineer` |

Any other email/password combination keeps `#login-view` visible and displays:
`Invalid email or password. Please try again.` inside `#login-error` (`data-testid="login-error"`).

---

## `localStorage` Keys & UI Contract

| Key | Purpose | Lifecycle |
| --- | --- | --- |
| `automatest_user` | Active session `{"email","name"}` | Removed on `#logout-btn` click |
| `automatest_cart` | Cart line items `[{"slug","title","price","qty"}]` | Cleared when `#place-order-btn` confirms an order |
| `automatest_orders` | Confirmed orders `[{"orderId","status","total",...}]` | Persists across reloads and logouts until `#clear-orders-btn` is clicked |
| `automatest_theme` | Optional UI theme override (`"light"` or `"dark"`) | Persists across reloads without flash-of-wrong-theme; defaults to OS `prefers-color-scheme` |
| `automatest_lab_mode` | Optional Wait-Lab preset (`"latency"`, `"stale-dom"`, or `"retry-once"`) | Strictly absent by default; cleared on `#lab-reset-btn` click or `?lab=off` |

### Opt-In Wait-Lab Synchronization Presets

For Selenium WebDriver and SHAFT Engine explicit-wait lessons, three deterministic Wait-Lab presets are available strictly opt-in via `?lab=<preset>` (completely disabled by default for zero timing regression; invalid values fail closed with `400`, and locked benchmark servers reject overrides with `409`):

| Query Param | Behavior | Synchronization Hooks (`data-testid` / ARIA) |
| --- | --- | --- |
| `?lab=latency` | Deterministic `350 ms` async delay on catalog hydration, Add-to-Cart, and Confirm Order | `html[data-lab-state="loading"|"ready"]`, `aria-busy`, `[data-testid="lab-live-status"]` |
| `?lab=stale-dom` | Controlled `180 ms` DOM node replacement on catalog cards & cart rows (teaches `StaleElementReferenceException` recovery) | `html[data-lab-dom-generation]`, `[data-lab-generation]`, `[data-testid="lab-live-status"]` |
| `?lab=retry-once` | First Confirm Order returns real HTTP `429 Too Many Requests` (`Retry-After: 1`) from `POST /__lab/retry-once`; second click returns `200` and confirms receipt | `[data-testid="lab-retry-alert"]` (`role="alert"`), `html[data-lab-http-status="429"|"200"]` |
| `?lab=off` (or `#lab-reset-btn`) | Cleanly disables Wait-Lab, clears `automatest_lab_mode`, and calls `POST /__lab/reset` | `[data-testid="lab-banner"]`, `[data-testid="lab-reset-btn"]` (`48px` target) |

### Caliber v2.1 UI Physics & Zero-CLS Lockups

- **Motion Primitives:** `ConfirmPulse` (`220ms`) on Add-to-Cart & order confirmation, `OpticalIconSwap` (`180ms`) on theme toggle, and `active_press_scale: 0.97` tactile press feedback with strict `@media (prefers-reduced-motion: reduce)` `0ms` fallback.
- **Zero-CLS Dual-Theme Lockups:** Storefront header & login lockups use semantic `<picture>` elements with explicit aspect geometry (`CLS <= 0.01`), WCAG 2.2 AA / SC 1.4.11 `#64748B` interactive borders, and `#F8FAFC` / `#162033` neutral Wait-Lab banner pill with a `6px` `#F59E0B` semantic warn dot.

### Security & Container Hardening

- **Strict HTTP Security Headers:** Every response from `ShopDemoServer` enforces `Content-Security-Policy` (`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, and `Permissions-Policy`.
- **Hardened Non-Root Container:** Multi-stage `Dockerfile` uses SHA-256 digest-pinned Eclipse Temurin 25 Alpine base images, runs as unprivileged UID/GID `10001:10001` with a read-only JAR (`0440`) and `-XX:-UsePerfData`, supports `--read-only --cap-drop=ALL --security-opt=no-new-privileges:true`, and ships an active `/health` `HEALTHCHECK`.
- **Automated Dependency Gate:** CI generates a full-scope Maven CycloneDX SBOM (`mvn -B -ntp -Psbom verify`) and scans both Maven and E2E Node lockfiles with Trivy for `HIGH`/`CRITICAL` vulnerabilities.

### Health Check

```http
GET /health
GET /healthz
```

```json
{"status":"UP","app":"automatest-shop-demo","version":"1.0.0"}
```

---

## Opt-In Benchmark Profiles (`v1.1.0+`)

Benchmark profiles are **strictly OFF by default** so zero-flag student startup serves the unmodified classpath static assets (`index.html`, `app.js`, `styles.css`, `theme.js`, `lab.js`, `favicon.svg`, `automatest-lockup-{light,dark}.svg`, and `/fonts/*`) with `/__benchmark/runtime.js` disabled (`404`). Released git tags **`v1.0.0`** (Course Repo B immutable pin) and **`v1.1.0`** (`AutomatestBench` immutable pin) remain permanently frozen and unmodified while `main` tracks the Caliber Design System v2.1 UI (with zero breaking DOM ID, `data-testid`, existing contract selector, slug, `localStorage`, copy, or existing route changes; adds `/favicon.svg`, `/automatest-lockup-{light,dark}.svg`, `/theme.js`, `/lab.js`, and `/fonts/*`).

| CLI Flag | Env Var | JVM Property | Allowed Values | Default |
| --- | --- | --- | --- | --- |
| `--benchmark-preset` | `BENCHMARK_PRESET` | `benchmark.preset` | `none`, `instant`, `slow-dom`, `flaky-api`, `locator-shift`, `full-chaos` | `none` |
| `--benchmark-mutation-profile` | `BENCHMARK_MUTATION_PROFILE` | `benchmark.mutation.profile` | `none`, `D1`, `D2`, `D3`, `D4`, `D5` | `none` |
| `--benchmark-negative-oracle` | `BENCHMARK_NEGATIVE_ORACLE` | `benchmark.negative.oracle` | `none`, `D6` | `none` |
| `--benchmark-dom-latency-ms` | `BENCHMARK_DOM_LATENCY_MS` | `benchmark.dom.latency.ms` | Integer `0..5000` (deterministic DOM render delay in ms) | `0` |
| `--benchmark-fault-rate` | `BENCHMARK_FAULT_RATE` | `benchmark.fault.rate` | Integer `0..100` (deterministic transient fault rate %) | `0` |
| `--benchmark-seed` | `BENCHMARK_SEED` | `benchmark.seed` | Unsigned 64-bit integer (`0..18446744073709551615`) | `42` when active |
| `--benchmark-print-manifest` | — | — | Flag (prints JSON manifest + SHA-256 digests and exits `0`) | Off |

Precedence: CLI args > JVM system properties > environment variables. Explicit `--benchmark-mutation-profile`, `--benchmark-dom-latency-ms`, and `--benchmark-fault-rate` flags override the defaults implied by `--benchmark-preset`. Invalid profiles, invalid presets, out-of-range latency/fault values, invalid seeds, missing values, unknown `--benchmark-*` options, or `--benchmark-seed` without an active mode **fail closed with exit code `2`**.

### Reproducible Benchmark Presets (SHAFT & Selenium WebDriver Course Runs)

| Preset | Effective Mode | Use Case |
| --- | --- | --- |
| `instant` / `none` | `0 ms` delay, `0%` faults, unmodified DOM | Default clean student & CI baseline runs |
| `slow-dom` | `domLatencyMs=250`, stable selectors | Testing explicit waits (`data-shop-ready="true"`) without `Thread.sleep` |
| `flaky-api` | `faultRatePercent=35`, stable selectors | Testing deterministic retry & transient error recovery (`503` probe + checkout alert) |
| `locator-shift` | `D5` combined locator/layout/copy shift + hydration | Evaluating self-healing locators & resilient page objects |
| `full-chaos` | `D5` + `domLatencyMs=200` + `faultRatePercent=30` | End-to-end SHAFT / WebDriver resilience stress benchmark |

### Opt-In Query Parameters & Deterministic Test Hooks

When started in default zero-flag mode, tests may opt in per browser session via query parameters on `/` (invalid values fail closed with `400`; when the server is launched with locked CLI/env benchmark flags, query overrides are rejected with `409`):

- `bench_preset`, `bench_profile`, `bench_oracle`, `bench_latency_ms`, `bench_fault_rate`, `bench_seed`
- Example: `http://localhost:8080/?bench_preset=slow-dom&bench_seed=42`

Safe, leak-free demo SUT synchronization & state hooks:

| Endpoint | Method | Purpose |
| --- | --- | --- |
| `/__benchmark/ready` | `GET` | Instant readiness & reset epoch check (`{"ready":true,"stateEpoch":0}`) |
| `/__benchmark/reset` | `POST` | Resets server probe fault sequence counter to `0` and bumps `stateEpoch` |
| `/__benchmark/probe` | `GET` | Deterministic seeded `200`/`503` + latency probe (active mode / query only; `404` when disabled) |
| `/__benchmark/seed-state?preset=<name>` | `GET` | Deterministic `localStorage` seed fixtures (`empty`, `student-cart`, `student-orders`, `engineer-empty`) |

| Profile | Name | Effect |
| --- | --- | --- |
| `D1` | `d1-id-rename` | Post-boot `id`/`name` rename with seed-derived suffix (`label[for]` updated) |
| `D2` | `d2-testid-drift` | Post-boot `data-testid` rename with seed-derived suffix |
| `D3` | `d3-class-layout-wrap` | Wrapper `<div>`s + `.cart-item`→`.basket-line`, `.order-row`→`.history-entry` with CSS aliases |
| `D4` | `d4-copy-label-shift` | Deterministic visible label, button, and placeholder rewrites |
| `D5` | `d5-combined-delayed-hydration` | `D1`–`D4` plus seed-bounded render delay (`120–300 ms`) and sticky-header height shift |
| `D6` | `d6-checkout-total-bug` | Composable negative oracle: `placeOrder()` drops one unit of the first cart item's price |

When active, order IDs use a deterministic Mulberry32 PRNG and timestamps use `2026-01-01T00:00:00.000Z`. Active profile metadata is **never** exposed in `/health`, `/healthz`, HTTP headers, HTML, `console.log`, or `window.__BENCHMARK_*`.

```bash
java -jar target/automatest-shop-demo.jar --benchmark-mutation-profile=D1 --benchmark-seed=42
java -jar target/automatest-shop-demo.jar --benchmark-preset=full-chaos --benchmark-seed=42
java -jar target/automatest-shop-demo.jar --benchmark-negative-oracle=D6 --benchmark-print-manifest
```

---

## Brand & Typography (`Caliber Duo` v1.0.0)

Self-hosted complete v1.0.0 suite synced from `AutomatestHQ/automatest-brain@8357f02afd` (`MIT OR OFL-1.1`, `0` third-party font CDN requests):

- **Lockups:** `assets/brand/automatest-lockup-{light,dark}.svg` (mirrored to `src/main/resources/static/` for HTTP serving, `data-geometry="caliber-v1"`, `962.2x240`, Space-Separated Title Case `Automatest`).
- **Fonts (`15,768 B` verified 4-weight WOFF2 suite + 4 TTF masters):** `CaliberDisplay-Bold.woff2` (`700`, `3,504 B`), `CaliberDisplay-SemiBold.woff2` (`600`, `3,480 B`), `CaliberText-Medium.woff2` (`500`, `3,952 B`), and `CaliberText-Regular.woff2` (`400`, `4,832 B`) served from `src/main/resources/static/fonts/` with `caliber-duo.css` (retaining `'JetBrains Mono'` for monospace); all 4 `.ttf` masters (`CaliberDisplay-Bold.ttf`, `CaliberDisplay-SemiBold.ttf`, `CaliberText-Medium.ttf`, `CaliberText-Regular.ttf`) archived under `assets/brand/fonts/` alongside `assets/brand/caliber-duo-font-manifest.json`.

---

## License

Released under the [MIT License](LICENSE).
