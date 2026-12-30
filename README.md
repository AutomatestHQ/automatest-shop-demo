<div align="center">
  <a href="https://www.automatest.org/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./assets/brand/automatest-lockup-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="./assets/brand/automatest-lockup-light.svg">
      <img alt="Automatest" src="./assets/brand/automatest-lockup-light.svg" width="481" height="120">
    </picture>
  </a>
</div>

# Automatest Demo Shop (`automatest-shop-demo`)

A zero-dependency, instant-starting **Java 25** demo e-commerce web application built specifically for **pure Selenium WebDriver** practice and CI grid automation.

- **100% Browser `window.localStorage` State:** Authentication (`automatest_user`), shopping cart (`automatest_cart`), and order history (`automatest_orders`) run entirely in client-side JavaScript—with **zero backend REST cart/order APIs**—so every test exercises real browser UI interactions and `JavascriptExecutor` / storage techniques.
- **Deterministic Selectors & Scroll Fold:** Every interactive element exposes stable `id` and `data-testid` attributes across a 12-item hardware catalog engineered so bottom rows sit below the `1920x1080` fold.
- **Zero External Runtime Dependencies:** Powered solely by the JDK standard `com.sun.net.httpserver.HttpServer` (`jdk.httpserver`), producing a tiny, permanently stable executable JAR.

---

## Quick Start

### Option 1 — Run the Release JAR Directly (Recommended for Students)

Requires **Java 25+**:

```bash
curl -fL -o automatest-shop-demo.jar \
  https://github.com/AutomatestHQ/automatest-shop-demo/releases/download/v1.0.0/automatest-shop-demo.jar

java -jar automatest-shop-demo.jar
```

Open **http://localhost:8080** (health probe: **http://localhost:8080/health**).

#### Customizing the Port

The server binds `0.0.0.0:<port>` using the following resolution priority:

1. `-Dport=<N>` (`java -Dport=9090 -jar automatest-shop-demo.jar` or `java -jar automatest-shop-demo.jar -Dport=9090`)
2. `PORT` environment variable (`PORT=9090 java -jar automatest-shop-demo.jar`)
3. `--port <N>` CLI flag (`java -jar automatest-shop-demo.jar --port 9090`)
4. Default: `8080`

### Option 2 — Run with Docker (Local or Selenium Grid Compose)

```bash
docker build -t automatest-shop-demo .
docker run --rm -p 8080:8080 automatest-shop-demo
```

Inside a Docker Compose network (for example alongside Selenium Grid), name the service `demo-app` and point tests to `http://demo-app:8080`.

### Option 3 — Build from Source

Requires **JDK 25** and **Apache Maven 3.9+**:

```bash
mvn clean verify package
java -jar target/automatest-shop-demo.jar
```

---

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

Benchmark profiles are **strictly OFF by default** so zero-flag student startup serves the unmodified classpath static assets (`index.html`, `app.js`, `styles.css`, `favicon.svg`, `automatest-lockup-{light,dark}.svg`, and `/fonts/*`) with `/__benchmark/runtime.js` disabled (`404`). Released git tags **`v1.0.0`** (Course Repo B immutable pin) and **`v1.1.0`** (`AutomatestBench` immutable pin) remain permanently frozen and unmodified while `main` tracks the Caliber Design System v2.0 UI (with zero breaking DOM ID, `data-testid`, existing contract selector, slug, `localStorage`, copy, or existing route changes; adds `/favicon.svg`, `/automatest-lockup-{light,dark}.svg`, and `/fonts/*`).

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
