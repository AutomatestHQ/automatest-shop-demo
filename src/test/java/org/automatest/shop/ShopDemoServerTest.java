package org.automatest.shop;

import org.automatest.shop.BenchmarkConfig.MutationProfile;
import org.automatest.shop.BenchmarkConfig.NegativeOracle;
import org.automatest.shop.BenchmarkConfig.Preset;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ShopDemoServerTest {

    // SHA-256 digest of the untouched v1.0.0 app.js contract asset.
    private static final String V1_APP_JS_SHA256 =
            "cbe6301d04b7de6f54530bc691929bf6df0ac91d45676a0c4275f82458afc834";

    private ShopDemoServer server;
    private HttpClient client;
    private String baseUrl;

    @BeforeEach
    void setUp() throws Exception {
        server = new ShopDemoServer(0);
        server.start();
        client = HttpClient.newHttpClient();
        baseUrl = "http://127.0.0.1:" + server.getPort();
    }

    @AfterEach
    void tearDown() {
        if (server != null) {
            server.stop(0);
        }
    }

    @Test
    void portResolutionFollowsPrecedenceContract() {
        Properties props = new Properties();
        props.setProperty("port", "9091");
        assertEquals(9091, ShopDemoServer.resolvePort(
                new String[]{"--port", "9093"},
                Map.of("PORT", "9092"),
                props
        ));

        assertEquals(18080, ShopDemoServer.resolvePort(
                new String[]{"-Dport=18080", "--port", "9093"},
                Map.of("PORT", "9092"),
                new Properties()
        ));

        assertEquals(9092, ShopDemoServer.resolvePort(
                new String[]{"--port", "9093"},
                Map.of("PORT", "9092"),
                new Properties()
        ));

        assertEquals(9093, ShopDemoServer.resolvePort(
                new String[]{"--port", "9093"},
                Map.of(),
                new Properties()
        ));

        assertEquals(8080, ShopDemoServer.resolvePort(
                new String[]{},
                Map.of(),
                new Properties()
        ));
    }

    @Test
    void healthAndHealthzEndpointsReturnExactUpPayload() throws Exception {
        for (String endpoint : List.of("/health", "/healthz")) {
            HttpResponse<String> resp = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + endpoint)).GET().build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertEquals(200, resp.statusCode());
            assertEquals("no-store", resp.headers().firstValue("Cache-Control").orElse(""));
            assertEquals(
                    "{\"status\":\"UP\",\"app\":\"automatest-shop-demo\",\"version\":\"1.0.0\"}",
                    resp.body()
            );
        }
    }

    @Test
    void zeroFlagStaticAssetsMatchClasspathAndDisableRuntimeEndpoint() throws Exception {
        assertArrayEquals(loadClasspathBytes("/static/index.html"), getBytes("/"));
        assertEquals(V1_APP_JS_SHA256, BenchmarkConfig.sha256Hex(getBytes("/app.js")));
        assertArrayEquals(loadClasspathBytes("/static/theme.js"), getBytes("/theme.js"));
        assertArrayEquals(loadClasspathBytes("/static/lab.js"), getBytes("/lab.js"));
        assertArrayEquals(loadClasspathBytes("/static/styles.css"), getBytes("/styles.css"));

        byte[] expectedFavicon = loadClasspathBytes("/static/favicon.svg");
        for (String faviconPath : List.of("/favicon.svg", "/favicon.ico")) {
            HttpResponse<byte[]> favResp = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + faviconPath)).GET().build(),
                    HttpResponse.BodyHandlers.ofByteArray()
            );
            assertEquals(200, favResp.statusCode());
            assertEquals("no-store", favResp.headers().firstValue("Cache-Control").orElse(""));
            assertEquals("image/svg+xml; charset=utf-8",
                    favResp.headers().firstValue("Content-Type").orElse(""));
            assertArrayEquals(expectedFavicon, favResp.body());

            HttpResponse<Void> favHead = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + faviconPath))
                            .method("HEAD", HttpRequest.BodyPublishers.noBody())
                            .build(),
                    HttpResponse.BodyHandlers.discarding()
            );
            assertEquals(200, favHead.statusCode());
            assertEquals("image/svg+xml; charset=utf-8",
                    favHead.headers().firstValue("Content-Type").orElse(""));
        }

        HttpResponse<String> htmlResp = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertFalse(htmlResp.body().contains("/__benchmark/runtime.js"));
        assertNoOracleLeak(htmlResp.body(), true);

        HttpResponse<String> runtimeResp = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__benchmark/runtime.js")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(404, runtimeResp.statusCode());

        Map<String, String> brandAssets = Map.of(
                "/fonts/caliber-duo.css", "text/css; charset=utf-8",
                "/fonts/CaliberDisplay-Bold.woff2", "font/woff2",
                "/fonts/CaliberDisplay-SemiBold.woff2", "font/woff2",
                "/fonts/CaliberText-Medium.woff2", "font/woff2",
                "/fonts/CaliberText-Regular.woff2", "font/woff2",
                "/automatest-lockup-light.svg", "image/svg+xml; charset=utf-8",
                "/automatest-lockup-dark.svg", "image/svg+xml; charset=utf-8"
        );
        for (Map.Entry<String, String> entry : brandAssets.entrySet()) {
            HttpResponse<byte[]> resp = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + entry.getKey())).GET().build(),
                    HttpResponse.BodyHandlers.ofByteArray()
            );
            assertEquals(200, resp.statusCode(), "Expected 200 for " + entry.getKey());
            assertEquals(entry.getValue(), resp.headers().firstValue("Content-Type").orElse(""));
            assertArrayEquals(loadClasspathBytes("/static" + entry.getKey()), resp.body());

            HttpResponse<Void> headResp = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + entry.getKey()))
                            .method("HEAD", HttpRequest.BodyPublishers.noBody())
                            .build(),
                    HttpResponse.BodyHandlers.discarding()
            );
            assertEquals(200, headResp.statusCode(), "Expected 200 HEAD for " + entry.getKey());
            assertEquals(entry.getValue(), headResp.headers().firstValue("Content-Type").orElse(""));
        }

        // Every url('./...') declared in caliber-duo.css must resolve to a bundled font/woff2 route.
        String duoCss = new String(loadClasspathBytes("/static/fonts/caliber-duo.css"),
                java.nio.charset.StandardCharsets.UTF_8);
        var urlMatcher = Pattern.compile("url\\('\\./([^']+)'\\)").matcher(duoCss);
        int fontUrlCount = 0;
        while (urlMatcher.find()) {
            fontUrlCount++;
            String fontPath = "/fonts/" + urlMatcher.group(1);
            HttpResponse<byte[]> fontResp = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + fontPath)).GET().build(),
                    HttpResponse.BodyHandlers.ofByteArray()
            );
            assertEquals(200, fontResp.statusCode(), "Missing font declared in caliber-duo.css: " + fontPath);
            assertEquals("font/woff2", fontResp.headers().firstValue("Content-Type").orElse(""));
        }
        assertEquals(4, fontUrlCount, "Expected all 4 Caliber Duo @font-face URLs");
    }

    @Test
    void indexHtmlAndStaticAssetsExposeMandatoryContract() throws Exception {
        HttpResponse<String> htmlResp = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, htmlResp.statusCode());
        String html = htmlResp.body();
        assertTrue(html.contains("<title>Automatest Demo Shop — Pure Selenium Testbed</title>"));
        assertTrue(html.contains("data-geometry=\"caliber-v1\""));
        assertTrue(html.contains("<meta name=\"color-scheme\" content=\"light dark\">"));
        assertTrue(html.contains("<link rel=\"icon\" type=\"image/svg+xml\" href=\"/favicon.svg\">"));
        assertTrue(html.contains("<script src=\"/theme.js\"></script>"));
        assertTrue(html.indexOf("<script src=\"/theme.js\"></script>") < html.indexOf("<link rel=\"stylesheet\" href=\"/styles.css\">"));
        assertTrue(html.contains("data-testid=\"theme-toggle-login\""));
        assertTrue(html.contains("data-testid=\"theme-toggle-nav\""));
        assertTrue(html.contains("<link rel=\"stylesheet\" href=\"/fonts/caliber-duo.css\">"));
        assertTrue(html.contains("<link rel=\"stylesheet\" href=\"/styles.css\">"));
        assertTrue(html.contains("<script src=\"/app.js\"></script>"));
        assertTrue(html.contains("<script src=\"/lab.js\"></script>"));
        assertTrue(html.contains("<picture class=\"brand-lockup\" data-dual-lockup=\"true\" data-geometry=\"caliber-v1\">"));
        assertTrue(html.contains("<picture class=\"nav-lockup-wrap\" data-dual-lockup=\"true\" data-geometry=\"caliber-v1\">"));
        assertTrue(html.contains("/automatest-lockup-light.svg"));
        assertTrue(html.contains("/automatest-lockup-dark.svg"));
        assertTrue(html.contains("data-testid=\"shop-live-status\""));
        assertTrue(html.contains("data-testid=\"lab-banner\""));
        assertTrue(html.contains("data-testid=\"lab-warn-dot\""));
        assertTrue(html.contains("data-testid=\"lab-mode-label\""));
        assertTrue(html.contains("data-testid=\"lab-live-status\""));
        assertTrue(html.contains("data-testid=\"lab-reset-btn\""));
        assertFalse(html.contains("data:image/svg+xml"));
        for (String marker : List.of(
                "data-testid=\"login-view\"",
                "data-testid=\"login-username\"",
                "data-testid=\"login-password\"",
                "data-testid=\"login-submit\"",
                "data-testid=\"login-error\"",
                "data-testid=\"app-shell\"",
                "data-testid=\"nav-user\"",
                "data-testid=\"nav-products\"",
                "data-testid=\"nav-cart\"",
                "data-testid=\"cart-count\"",
                "data-testid=\"nav-orders\"",
                "data-testid=\"logout-btn\"",
                "data-testid=\"products-section\"",
                "data-testid=\"search-input\"",
                "data-testid=\"category-filter\"",
                "data-testid=\"product-grid\"",
                "data-testid=\"cart-section\"",
                "data-testid=\"empty-cart-msg\"",
                "data-testid=\"cart-items\"",
                "data-testid=\"cart-total\"",
                "data-testid=\"shipping-name\"",
                "data-testid=\"shipping-address\"",
                "data-testid=\"shipping-city\"",
                "data-testid=\"shipping-country\"",
                "data-testid=\"place-order-btn\"",
                "data-testid=\"order-confirmation\"",
                "data-testid=\"confirmation-heading\"",
                "data-testid=\"order-id\"",
                "data-testid=\"order-status\"",
                "data-testid=\"order-total\"",
                "data-testid=\"view-orders-btn\"",
                "data-testid=\"orders-section\"",
                "data-testid=\"no-orders-msg\"",
                "data-testid=\"orders-list\"",
                "data-testid=\"clear-orders-btn\""
        )) {
            assertTrue(html.contains(marker), "Missing HTML marker: " + marker);
        }

        HttpResponse<String> cssResp = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/styles.css")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, cssResp.statusCode());
        assertTrue(Pattern.compile("\\.product-card\\s*\\{[^}]*min-height:\\s*380px\\s*(?:;|})")
                .matcher(cssResp.body()).find(), "Missing min-height: 380px on .product-card");
        assertTrue(cssResp.body().contains("@media (prefers-color-scheme: dark)"));
        assertTrue(cssResp.body().contains("#0F172A"));
        assertTrue(cssResp.body().contains("#005596"));
        assertTrue(cssResp.body().contains("#C4162A"));
        assertTrue(cssResp.body().contains("var(--caliber-font-display)"));
        assertTrue(cssResp.body().contains("var(--caliber-font-text)"));
        assertTrue(cssResp.body().contains(".cart-item"));
        assertTrue(cssResp.body().contains(".order-row"));
        assertTrue(cssResp.body().contains(".order-row-id"));
        assertTrue(cssResp.body().contains(".order-row-status"));
        assertTrue(cssResp.body().contains(".order-row-total"));
        assertTrue(cssResp.body().contains("prefers-reduced-motion: reduce"));
        assertTrue(cssResp.body().contains("caliber-confirm-pulse"));
        assertTrue(cssResp.body().contains("caliber-optical-icon-swap"));
        assertTrue(cssResp.body().contains("--caliber-dur-confirm-pulse: 220ms;"));
        assertTrue(cssResp.body().contains("--caliber-dur-optical-swap: 180ms;"));
        assertTrue(cssResp.body().contains("--caliber-active-press-scale: 0.97;"));
        assertTrue(cssResp.body().contains("#F59E0B"));
        assertTrue(cssResp.body().contains("tabular-nums slashed-zero"));
        assertTrue(cssResp.body().contains("100svh"));
        assertTrue(cssResp.body().contains("#64748B"));

        HttpResponse<String> jsResp = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/app.js")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, jsResp.statusCode());
        String js = jsResp.body();
        for (String slug : List.of(
                "mechanical-keyboard",
                "wireless-mouse",
                "4k-monitor",
                "usb-c-dock",
                "studio-mic",
                "key-light",
                "laptop-stand",
                "webcam-4k",
                "noise-headphones",
                "desk-mat",
                "monitor-arm",
                "ergonomic-footrest"
        )) {
            assertTrue(js.contains(slug), "Missing product slug: " + slug);
        }
        assertTrue(js.contains("automatest_user"));
        assertTrue(js.contains("automatest_cart"));
        assertTrue(js.contains("automatest_orders"));
        assertTrue(js.contains("Invalid email or password. Please try again."));
        assertTrue(js.contains("Automatest Student"));
        assertTrue(js.contains("QA Engineer"));
        assertTrue(html.contains("Your cart is empty."));
        assertTrue(html.contains("id=\"order-status\" data-testid=\"order-status\" class=\"status-badge\">Confirmed</span>"));
        assertTrue(html.contains("value=\"Automatest Student\""));
        assertTrue(html.contains("value=\"Sheikh Zayed Tech Park, Building 4\""));
        assertTrue(html.contains("value=\"Giza\""));
        assertTrue(html.contains("<option value=\"Egypt\" selected>Egypt</option>"));
        assertTrue(html.contains("id=\"login-form\""));
        assertTrue(html.contains("id=\"app-shell\""));
        assertTrue(html.contains("id=\"cart-items\""));
        assertTrue(html.contains("id=\"shipping-panel\""));
        assertTrue(html.contains("id=\"no-orders-msg\""));
        assertTrue(html.contains("id=\"orders-list\""));
        assertTrue(html.contains("id=\"login-btn\""));
        assertTrue(html.contains("id=\"cart-badge\""));
        assertTrue(html.contains("id=\"nav-user\""));
        assertTrue(html.contains("id=\"full-name\""));
        assertTrue(html.contains("id=\"street-address\""));
        assertTrue(html.contains("id=\"city\""));
        assertTrue(html.contains("id=\"country\""));
    }

    @Test
    void strictSecurityHeadersEnforcedOnAllResponses() throws Exception {
        for (String path : List.of(
                "/",
                "/index.html",
                "/styles.css",
                "/app.js",
                "/theme.js",
                "/lab.js",
                "/health",
                "/healthz",
                "/favicon.svg",
                "/automatest-lockup-light.svg",
                "/automatest-lockup-dark.svg",
                "/fonts/caliber-duo.css",
                "/__benchmark/ready",
                "/does-not-exist",
                "/?bench_profile=D9"
        )) {
            HttpResponse<String> resp = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + path)).GET().build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertSecurityHeaders(resp, "GET " + path);
        }

        HttpResponse<Void> headResp = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/"))
                        .method("HEAD", HttpRequest.BodyPublishers.noBody())
                        .build(),
                HttpResponse.BodyHandlers.discarding()
        );
        assertEquals(200, headResp.statusCode());
        assertSecurityHeaders(headResp, "HEAD /");

        HttpResponse<String> post405 = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/api/cart"))
                        .POST(HttpRequest.BodyPublishers.ofString("{}"))
                        .build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(405, post405.statusCode());
        assertSecurityHeaders(post405, "POST /api/cart");

        HttpResponse<String> reset200 = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__benchmark/reset"))
                        .POST(HttpRequest.BodyPublishers.noBody())
                        .build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, reset200.statusCode());
        assertSecurityHeaders(reset200, "POST /__benchmark/reset");

        HttpResponse<String> themeJs = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/theme.js")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, themeJs.statusCode());
        assertEquals("application/javascript; charset=utf-8",
                themeJs.headers().firstValue("Content-Type").orElse(""));
        assertNoOracleLeak(themeJs.body(), false);
        assertNoOracleLeak(themeJs.headers().map().toString(), false);

        HttpResponse<String> labJs = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/lab.js")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, labJs.statusCode());
        assertEquals("application/javascript; charset=utf-8",
                labJs.headers().firstValue("Content-Type").orElse(""));
        assertNoOracleLeak(labJs.body(), false);
        assertNoOracleLeak(labJs.headers().map().toString(), false);
    }

    private static void assertSecurityHeaders(HttpResponse<?> resp, String label) {
        String csp = resp.headers().firstValue("Content-Security-Policy").orElse("");
        assertEquals(ShopDemoServer.CONTENT_SECURITY_POLICY, csp, label + ": CSP mismatch");
        assertFalse(csp.contains("unsafe-inline"), label + ": CSP must not allow unsafe-inline");
        assertFalse(csp.contains("unsafe-eval"), label + ": CSP must not allow unsafe-eval");
        assertEquals("nosniff",
                resp.headers().firstValue("X-Content-Type-Options").orElse(""),
                label + ": missing X-Content-Type-Options");
        assertEquals("no-referrer",
                resp.headers().firstValue("Referrer-Policy").orElse(""),
                label + ": missing Referrer-Policy");
        assertEquals("DENY",
                resp.headers().firstValue("X-Frame-Options").orElse(""),
                label + ": missing X-Frame-Options");
        assertEquals(ShopDemoServer.PERMISSIONS_POLICY,
                resp.headers().firstValue("Permissions-Policy").orElse(""),
                label + ": missing Permissions-Policy");
    }

    @Test
    void backendOrderAndCartApiEndpointsDoNotExist() throws Exception {
        HttpResponse<String> getApi = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/api/orders")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(404, getApi.statusCode());

        HttpResponse<String> postApi = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/api/cart"))
                        .POST(HttpRequest.BodyPublishers.ofString("{}"))
                        .build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(405, postApi.statusCode());
    }

    @Test
    void benchmarkConfigParsesPrecedenceAndFailsClosed() {
        BenchmarkConfig defaults = BenchmarkConfig.parse(new String[]{}, Map.of(), new Properties());
        assertFalse(defaults.isActive());
        assertEquals(MutationProfile.NONE, defaults.mutationProfile());
        assertEquals(NegativeOracle.NONE, defaults.negativeOracle());
        assertEquals("BenchmarkConfig[redacted]", defaults.toString());

        BenchmarkConfig envCfg = BenchmarkConfig.parse(
                new String[]{},
                Map.of("BENCHMARK_MUTATION_PROFILE", "D2", "BENCHMARK_SEED", "99"),
                new Properties()
        );
        assertEquals(MutationProfile.D2, envCfg.mutationProfile());
        assertEquals(99L, envCfg.effectiveSeed());

        Properties props = new Properties();
        props.setProperty("benchmark.mutation.profile", "D3");
        props.setProperty("benchmark.negative.oracle", "D6");
        BenchmarkConfig propOverridesEnv = BenchmarkConfig.parse(
                new String[]{},
                Map.of("BENCHMARK_MUTATION_PROFILE", "D2"),
                props
        );
        assertEquals(MutationProfile.D3, propOverridesEnv.mutationProfile());
        assertEquals(NegativeOracle.D6, propOverridesEnv.negativeOracle());
        assertEquals(BenchmarkConfig.DEFAULT_SEED, propOverridesEnv.effectiveSeed());

        BenchmarkConfig cliOverridesAll = BenchmarkConfig.parse(
                new String[]{"--benchmark-mutation-profile=D5", "-Dbenchmark.mutation.profile=D2", "--benchmark-seed", "18446744073709551615"},
                Map.of("BENCHMARK_MUTATION_PROFILE", "D1"),
                props
        );
        assertEquals(MutationProfile.D5, cliOverridesAll.mutationProfile());
        assertEquals(NegativeOracle.D6, cliOverridesAll.negativeOracle());
        assertEquals("18446744073709551615", Long.toUnsignedString(cliOverridesAll.effectiveSeed()));

        BenchmarkConfig lowerCaseAndZeroSeed = BenchmarkConfig.parse(
                new String[]{"--benchmark-mutation-profile=d1", "--benchmark-seed=0"},
                Map.of(),
                new Properties()
        );
        assertEquals(MutationProfile.D1, lowerCaseAndZeroSeed.mutationProfile());
        assertEquals(0L, lowerCaseAndZeroSeed.effectiveSeed());

        // Fail-closed invalid inputs
        assertThrows(IllegalArgumentException.class, () ->
                BenchmarkConfig.parse(new String[]{"--benchmark-mutation-profile=D6"}, Map.of(), new Properties()));
        assertThrows(IllegalArgumentException.class, () ->
                BenchmarkConfig.parse(new String[]{"--benchmark-negative-oracle=D1"}, Map.of(), new Properties()));
        assertThrows(IllegalArgumentException.class, () ->
                BenchmarkConfig.parse(new String[]{"--benchmark-mutation-profile=D1", "--benchmark-seed=-1"}, Map.of(), new Properties()));
        assertThrows(IllegalArgumentException.class, () ->
                BenchmarkConfig.parse(new String[]{"--benchmark-mutation-profile=D1", "--benchmark-seed=+7"}, Map.of(), new Properties()));
        assertThrows(IllegalArgumentException.class, () ->
                BenchmarkConfig.parse(new String[]{"--benchmark-mutation-profile=D1", "--benchmark-seed=18446744073709551616"}, Map.of(), new Properties()));
        assertThrows(IllegalArgumentException.class, () ->
                BenchmarkConfig.parse(new String[]{"--benchmark-seed=42"}, Map.of(), new Properties()));
        assertThrows(IllegalArgumentException.class, () ->
                BenchmarkConfig.parse(new String[]{"--benchmark-mutation-profile"}, Map.of(), new Properties()));
        assertThrows(IllegalArgumentException.class, () ->
                BenchmarkConfig.parse(new String[]{"--benchmark-mutation-profile="}, Map.of(), new Properties()));
        assertThrows(IllegalArgumentException.class, () ->
                BenchmarkConfig.parse(new String[]{"--benchmark-unknown=1"}, Map.of(), new Properties()));
        assertThrows(IllegalArgumentException.class, () ->
                BenchmarkConfig.parse(new String[]{"--benchmark-print-manifest=true"}, Map.of(), new Properties()));
        assertThrows(IllegalArgumentException.class, () ->
                BenchmarkConfig.parse(new String[]{}, Map.of("BENCHMARK_MUTATION_PROFILE", "bad"), new Properties()));
        assertThrows(IllegalArgumentException.class, () ->
                BenchmarkConfig.parse(new String[]{}, Map.of("BENCHMARK_SEED", "42"), new Properties()));
    }

    @Test
    void activeProfilesInjectAfterAppJsNeverLeakAndPreserveDelegation() throws Exception {
        for (BenchmarkConfig cfg : List.of(
                new BenchmarkConfig(MutationProfile.D1, NegativeOracle.NONE, 12345L, false),
                new BenchmarkConfig(MutationProfile.D2, NegativeOracle.NONE, 12345L, false),
                new BenchmarkConfig(MutationProfile.D3, NegativeOracle.NONE, 12345L, false),
                new BenchmarkConfig(MutationProfile.D4, NegativeOracle.NONE, 12345L, false),
                new BenchmarkConfig(MutationProfile.D5, NegativeOracle.NONE, 12345L, false),
                new BenchmarkConfig(MutationProfile.NONE, NegativeOracle.D6, 12345L, false),
                new BenchmarkConfig(MutationProfile.D5, NegativeOracle.D6, 12345L, false))) {
            MutationProfile mp = cfg.mutationProfile();
            NegativeOracle oracle = cfg.negativeOracle();
            ShopDemoServer active = new ShopDemoServer(0, cfg);
            active.start();
            try {
                String url = "http://127.0.0.1:" + active.getPort();
                for (String ep : List.of("/health", "/healthz")) {
                    HttpResponse<String> h = client.send(
                            HttpRequest.newBuilder(URI.create(url + ep)).GET().build(),
                            HttpResponse.BodyHandlers.ofString()
                    );
                    assertEquals(200, h.statusCode());
                    assertEquals(ShopDemoServer.HEALTH_JSON, h.body());
                    assertNoOracleLeak(h.headers().map().toString(), false);
                    assertNoOracleLeak(h.body(), false);

                    HttpResponse<Void> head = client.send(
                            HttpRequest.newBuilder(URI.create(url + ep))
                                    .method("HEAD", HttpRequest.BodyPublishers.noBody())
                                    .build(),
                            HttpResponse.BodyHandlers.discarding()
                    );
                    assertEquals(200, head.statusCode());
                }

                HttpResponse<String> htmlResp = client.send(
                        HttpRequest.newBuilder(URI.create(url + "/")).GET().build(),
                        HttpResponse.BodyHandlers.ofString()
                );
                assertEquals(200, htmlResp.statusCode());
                String html = htmlResp.body();
                int appIdx = html.indexOf("<script src=\"/app.js\"></script>");
                int rtIdx = html.indexOf("<script src=\"/__benchmark/runtime.js\"></script>");
                int bodyIdx = html.indexOf("</body>");
                assertTrue(appIdx > 0 && rtIdx > appIdx && bodyIdx > rtIdx);
                assertNoOracleLeak(htmlResp.headers().map().toString(), false);
                assertNoOracleLeak(html, true);

                HttpResponse<String> rtResp = client.send(
                        HttpRequest.newBuilder(URI.create(url + "/__benchmark/runtime.js")).GET().build(),
                        HttpResponse.BodyHandlers.ofString()
                );
                assertEquals(200, rtResp.statusCode());
                assertEquals("no-store", rtResp.headers().firstValue("Cache-Control").orElse(""));
                String js = rtResp.body();
                assertNoOracleLeak(rtResp.headers().map().toString(), false);
                assertNoOracleLeak(js, false);
                assertFalse(js.contains("data-add-slug"));
                assertFalse(js.contains("data-action"));
                assertFalse(js.contains("data-slug"));
                assertTrue(js.contains("2026-01-01T00:00:00.000Z"));
                if (oracle == NegativeOracle.D6) {
                    assertTrue(js.contains("automatest_orders"));
                } else {
                    assertFalse(js.contains("automatest_orders"));
                }
                if (mp == MutationProfile.D1 || mp == MutationProfile.D5) {
                    assertTrue(js.contains("document.body||document"));
                }
                if (mp == MutationProfile.D3 || mp == MutationProfile.D5) {
                    assertTrue(js.contains(".layout-frame>.login-card{margin:0 auto;}"));
                }
                if (mp == MutationProfile.D5) {
                    int delay = BenchmarkRuntimeScript.deriveHydrationDelayMs(12345L);
                    assertTrue(delay >= 120 && delay <= 300);
                    assertTrue(js.contains("DELAY_MS=" + delay + ";"));
                    assertTrue(js.contains("min-height:96px"));
                }
            } finally {
                active.stop(0);
            }
        }
    }

    @Test
    void runtimeScriptAndManifestAreDeterministicPerProfileAndSeed() throws Exception {
        BenchmarkConfig cfgA = new BenchmarkConfig(MutationProfile.D5, NegativeOracle.D6, 777L, false);
        BenchmarkConfig cfgB = new BenchmarkConfig(MutationProfile.D5, NegativeOracle.D6, 777L, false);
        BenchmarkConfig cfgC = new BenchmarkConfig(MutationProfile.D5, NegativeOracle.D6, 778L, false);

        byte[] rtA = BenchmarkRuntimeScript.generate(cfgA);
        byte[] rtB = BenchmarkRuntimeScript.generate(cfgB);
        byte[] rtC = BenchmarkRuntimeScript.generate(cfgC);
        assertArrayEquals(rtA, rtB);
        assertFalse(BenchmarkConfig.sha256Hex(rtA).equals(BenchmarkConfig.sha256Hex(rtC)));

        String manifestA = ShopDemoServer.buildManifest(cfgA);
        String manifestB = ShopDemoServer.buildManifest(cfgB);
        assertEquals(manifestA, manifestB);
        assertTrue(manifestA.contains("\"schema\": \"automatest-shop-demo.benchmark/v1\""));
        assertTrue(manifestA.contains("\"appVersion\": \"1.1.0\""));
        assertTrue(manifestA.contains("\"healthVersion\": \"1.0.0\""));
        assertTrue(manifestA.contains("\"mutationProfileName\": \"d5-combined-delayed-hydration\""));
        assertTrue(manifestA.contains("\"negativeOracleName\": \"d6-checkout-total-bug\""));
        assertTrue(manifestA.contains(BenchmarkConfig.sha256Hex(loadClasspathBytes("/static/index.html"))));
        assertTrue(manifestA.contains(V1_APP_JS_SHA256));
        assertTrue(manifestA.contains(BenchmarkConfig.sha256Hex(loadClasspathBytes("/static/styles.css"))));
        assertTrue(manifestA.contains(BenchmarkConfig.sha256Hex(rtA)));

        String offManifest = ShopDemoServer.buildManifest(BenchmarkConfig.disabled());
        assertTrue(offManifest.contains("\"active\": false"));
        assertTrue(offManifest.contains("\"runtimeScriptSha256\": null"));
        assertTrue(offManifest.contains("\"seed\": null"));
        assertTrue(offManifest.contains("\"preset\": \"none\""));
        assertTrue(offManifest.contains("\"domLatencyMs\": 0"));
        assertTrue(offManifest.contains("\"faultRatePercent\": 0"));
    }

    @Test
    void benchmarkPresetsLatencyFaultRateAndFailClosedParsing() {
        BenchmarkConfig slowDom = BenchmarkConfig.parse(
                new String[]{"--benchmark-preset=slow-dom", "--benchmark-seed=101"},
                Map.of(),
                new Properties()
        );
        assertTrue(slowDom.isActive());
        assertEquals(Preset.SLOW_DOM, slowDom.preset());
        assertEquals(MutationProfile.NONE, slowDom.mutationProfile());
        assertEquals(250, slowDom.domLatencyMs());
        assertEquals(0, slowDom.faultRatePercent());
        assertEquals(101L, slowDom.effectiveSeed());

        BenchmarkConfig flakyApi = BenchmarkConfig.parse(
                new String[]{},
                Map.of("BENCHMARK_PRESET", "flaky-api", "BENCHMARK_SEED", "7"),
                new Properties()
        );
        assertEquals(Preset.FLAKY_API, flakyApi.preset());
        assertEquals(35, flakyApi.faultRatePercent());
        assertEquals(0, flakyApi.domLatencyMs());

        BenchmarkConfig fullChaosOverride = BenchmarkConfig.parse(
                new String[]{"--benchmark-preset=full-chaos", "--benchmark-dom-latency-ms=120", "--benchmark-fault-rate=50"},
                Map.of(),
                new Properties()
        );
        assertEquals(Preset.FULL_CHAOS, fullChaosOverride.preset());
        assertEquals(MutationProfile.D5, fullChaosOverride.mutationProfile());
        assertEquals(120, fullChaosOverride.domLatencyMs());
        assertEquals(50, fullChaosOverride.faultRatePercent());
        assertEquals(120, fullChaosOverride.effectiveDomDelayMs());

        BenchmarkConfig instant = BenchmarkConfig.parse(
                new String[]{"--benchmark-preset=instant"},
                Map.of(),
                new Properties()
        );
        assertFalse(instant.isActive());

        assertThrows(IllegalArgumentException.class, () ->
                BenchmarkConfig.parse(new String[]{"--benchmark-preset=unknown"}, Map.of(), new Properties()));
        assertThrows(IllegalArgumentException.class, () ->
                BenchmarkConfig.parse(new String[]{"--benchmark-dom-latency-ms=-1"}, Map.of(), new Properties()));
        assertThrows(IllegalArgumentException.class, () ->
                BenchmarkConfig.parse(new String[]{"--benchmark-dom-latency-ms=5001"}, Map.of(), new Properties()));
        assertThrows(IllegalArgumentException.class, () ->
                BenchmarkConfig.parse(new String[]{"--benchmark-fault-rate=101"}, Map.of(), new Properties()));
        assertThrows(IllegalArgumentException.class, () ->
                BenchmarkConfig.parse(new String[]{"--benchmark-preset=instant", "--benchmark-seed=42"}, Map.of(), new Properties()));
    }

    @Test
    void queryFlagOptInAndTestHooksAreDeterministicAndFailClosed() throws Exception {
        // Default server: ready + seed-state work; probe returns 404 without query params
        HttpResponse<String> readyResp = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__benchmark/ready")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, readyResp.statusCode());
        assertTrue(readyResp.body().contains("\"ready\":true"));
        assertNoOracleLeak(readyResp.body(), false);

        HttpResponse<String> defaultProbe = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__benchmark/probe")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(404, defaultProbe.statusCode());

        // Seed state endpoint returns deterministic fixtures and rejects unknown presets
        HttpResponse<String> seedCart = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__benchmark/seed-state?preset=student-cart")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, seedCart.statusCode());
        assertTrue(seedCart.body().contains("\"preset\":\"student-cart\""));
        assertTrue(seedCart.body().contains("mechanical-keyboard"));

        HttpResponse<String> badSeedPreset = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__benchmark/seed-state?preset=bogus")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(400, badSeedPreset.statusCode());

        // Query-flag opt-in on default server injects runtime script and serves deterministic runtime.js
        String query = "bench_latency_ms=25&bench_fault_rate=50&bench_seed=42";
        HttpResponse<String> htmlQ = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/?" + query)).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, htmlQ.statusCode());
        assertTrue(htmlQ.body().contains("/__benchmark/runtime.js?bench_latency_ms=25&amp;bench_fault_rate=50&amp;bench_seed=42"));

        HttpResponse<String> rtQ = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__benchmark/runtime.js?" + query)).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, rtQ.statusCode());
        assertTrue(rtQ.body().contains("DELAY_MS=25;"));
        assertTrue(rtQ.body().contains("FAULT_RATE=50;"));
        assertNoOracleLeak(rtQ.body(), false);

        // Fail-closed invalid query params -> 400
        for (String badQuery : List.of(
                "bench_profile=D9",
                "bench_seed=42",
                "bench_fault_rate=101",
                "bench_latency_ms=9999",
                "bench_unknown=1"
        )) {
            HttpResponse<String> bad = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + "/?" + badQuery)).GET().build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertEquals(400, bad.statusCode(), "Expected 400 for query: " + badQuery);
        }

        // Deterministic probe sequence repeats identically after POST /__benchmark/reset
        BenchmarkConfig faultCfg = new BenchmarkConfig(
                MutationProfile.NONE, NegativeOracle.NONE, Preset.FLAKY_API, 10, 50, 42L, false
        );
        ShopDemoServer benchServer = new ShopDemoServer(0, faultCfg);
        benchServer.start();
        try {
            String bUrl = "http://127.0.0.1:" + benchServer.getPort();

            // Locked server rejects query overrides with 409
            HttpResponse<String> conflict = client.send(
                    HttpRequest.newBuilder(URI.create(bUrl + "/?bench_preset=slow-dom")).GET().build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertEquals(409, conflict.statusCode());

            // Non-POST to reset fails with 405
            HttpResponse<String> getReset = client.send(
                    HttpRequest.newBuilder(URI.create(bUrl + "/__benchmark/reset")).GET().build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertEquals(405, getReset.statusCode());

            java.util.ArrayList<String> seqRun1 = new java.util.ArrayList<>();
            for (int i = 0; i < 6; i++) {
                HttpResponse<String> p = client.send(
                        HttpRequest.newBuilder(URI.create(bUrl + "/__benchmark/probe")).GET().build(),
                        HttpResponse.BodyHandlers.ofString()
                );
                assertNoOracleLeak(p.body(), false);
                seqRun1.add(p.statusCode() + ":" + p.body());
            }

            HttpResponse<String> resetResp = client.send(
                    HttpRequest.newBuilder(URI.create(bUrl + "/__benchmark/reset"))
                            .POST(HttpRequest.BodyPublishers.noBody())
                            .build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertEquals(200, resetResp.statusCode());
            assertTrue(resetResp.body().contains("\"reset\":true"));
            assertTrue(resetResp.body().contains("\"stateEpoch\":1"));

            java.util.ArrayList<String> seqRun2 = new java.util.ArrayList<>();
            for (int i = 0; i < 6; i++) {
                HttpResponse<String> p = client.send(
                        HttpRequest.newBuilder(URI.create(bUrl + "/__benchmark/probe")).GET().build(),
                        HttpResponse.BodyHandlers.ofString()
                );
                seqRun2.add(p.statusCode() + ":" + p.body());
            }

            assertEquals(seqRun1, seqRun2, "Identical seed must repeat exact probe fault/delay sequence after reset");
            assertTrue(seqRun1.stream().anyMatch(s -> s.startsWith("503:")), "50% fault rate with seed=42 should produce at least one 503 in 6 probes");
            assertTrue(seqRun1.stream().anyMatch(s -> s.startsWith("200:")), "50% fault rate with seed=42 should produce at least one 200 in 6 probes");

            // HEAD /__benchmark/probe must NOT advance probeSequence
            client.send(
                    HttpRequest.newBuilder(URI.create(bUrl + "/__benchmark/reset"))
                            .POST(HttpRequest.BodyPublishers.noBody())
                            .build(),
                    HttpResponse.BodyHandlers.discarding()
            );
            HttpResponse<Void> headProbe = client.send(
                    HttpRequest.newBuilder(URI.create(bUrl + "/__benchmark/probe"))
                            .method("HEAD", HttpRequest.BodyPublishers.noBody())
                            .build(),
                    HttpResponse.BodyHandlers.discarding()
            );
            assertTrue(headProbe.statusCode() == 200 || headProbe.statusCode() == 503);
            HttpResponse<String> firstAfterHead = client.send(
                    HttpRequest.newBuilder(URI.create(bUrl + "/__benchmark/probe")).GET().build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertTrue(firstAfterHead.body().contains("\"seq\":0"), "HEAD probe must not increment probe sequence");
        } finally {
            benchServer.stop(0);
        }

        // Canonical query preserves explicit bench_profile=none override on preset with default D5
        BenchmarkConfig noneOverride = BenchmarkConfig.parseQuery(
                "bench_preset=locator-shift&bench_profile=none&bench_oracle=D6&bench_seed=42"
        );
        assertEquals(MutationProfile.NONE, noneOverride.mutationProfile());
        String canonical = noneOverride.toCanonicalQuery();
        assertTrue(canonical.contains("bench_profile=none"), "toCanonicalQuery must preserve explicit none override: " + canonical);
        BenchmarkConfig roundTripped = BenchmarkConfig.parseQuery(canonical);
        assertEquals(MutationProfile.NONE, roundTripped.mutationProfile());
        assertEquals(NegativeOracle.D6, roundTripped.negativeOracle());

        // Duplicates, signed +1, and control-char JSON escaping over HTTP
        for (String badPath : List.of(
                "/__benchmark/seed-state?preset=empty&preset=student-cart",
                "/__benchmark/probe?bench_fault_rate=50&seq=+1",
                "/__benchmark/probe?bench_fault_rate=50&seq=%2B1",
                "/__benchmark/probe?bench_fault_rate=50&seq=1&seq=2",
                "/?bench_profile=bad%0Aline"
        )) {
            HttpResponse<String> badResp = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + badPath)).GET().build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertEquals(400, badResp.statusCode(), "Expected 400 for " + badPath);
            assertFalse(badResp.body().contains("\n"), "Error JSON must escape control chars: " + badResp.body());
        }

        // Direct malformed percent-encoding unit checks (fail closed on target/bench params, ignore unrelated params)
        assertThrows(IllegalArgumentException.class, () -> BenchmarkConfig.parseQuery("bench_profile=%ZZ"));
        assertThrows(IllegalArgumentException.class, () -> BenchmarkConfig.parseQuery("bench_%ZZ=1"));
        assertThrows(IllegalArgumentException.class, () -> ShopDemoServer.extractQueryParam("preset=%ZZ", "preset"));
        assertThrows(IllegalArgumentException.class, () -> ShopDemoServer.extractQueryParam("seq=%ZZ", "seq"));
        assertEquals(null, BenchmarkConfig.parseQuery("utm=%ZZ"));
        assertEquals(null, ShopDemoServer.extractQueryParam("utm=%ZZ", "preset"));
    }

    @Test
    void waitLabQueryValidationAndRetryOnceHttp429Contract() throws Exception {
        // Valid opt-in ?lab= presets return unmodified 200 HTML with full security headers
        for (String valid : List.of("latency", "stale-dom", "retry-once", "off", "none", "reset", "LATENCY")) {
            HttpResponse<String> resp = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + "/?lab=" + valid)).GET().build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertEquals(200, resp.statusCode(), "Expected 200 for ?lab=" + valid);
            assertSecurityHeaders(resp, "GET /?lab=" + valid);
            assertNoOracleLeak(resp.body(), true);
        }

        // Invalid, blank, missing-value, duplicate, control-char, or combined bench+lab queries fail closed with 400
        for (String badQuery : List.of(
                "lab",
                "lab=invalid",
                "lab=",
                "lab=latency&lab=stale-dom",
                "lab=bad%0Aline",
                "lab=latency&bench_preset=slow-dom"
        )) {
            HttpResponse<String> resp = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + "/?" + badQuery)).GET().build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertEquals(400, resp.statusCode(), "Expected 400 for ?" + badQuery);
            assertFalse(resp.body().contains("\n"), "Error JSON must escape control chars: " + resp.body());
            assertSecurityHeaders(resp, "GET /?" + badQuery);
        }
        assertThrows(IllegalArgumentException.class, () -> ShopDemoServer.validateLabQueryParam("lab=%ZZ"));

        // Locked benchmark server rejects ?lab= override AND /__lab/* endpoints with 409
        ShopDemoServer locked = new ShopDemoServer(0, new BenchmarkConfig(
                MutationProfile.D1, NegativeOracle.NONE, 42L, false
        ));
        locked.start();
        try {
            String lockedBase = "http://127.0.0.1:" + locked.getPort();
            HttpResponse<String> conflict = client.send(
                    HttpRequest.newBuilder(URI.create(lockedBase + "/?lab=latency"))
                            .GET().build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertEquals(409, conflict.statusCode());
            assertSecurityHeaders(conflict, "locked GET /?lab=latency");

            for (String lockedLabEp : List.of("/__lab/retry-once?session=s1", "/__lab/reset")) {
                HttpResponse<String> lockedPost = client.send(
                        HttpRequest.newBuilder(URI.create(lockedBase + lockedLabEp))
                                .POST(HttpRequest.BodyPublishers.noBody()).build(),
                        HttpResponse.BodyHandlers.ofString()
                );
                assertEquals(409, lockedPost.statusCode(), "Expected 409 on locked server for POST " + lockedLabEp);
                assertSecurityHeaders(lockedPost, "locked POST " + lockedLabEp);
            }
        } finally {
            locked.stop(0);
        }

        // Non-POST requests to /__lab/retry-once and /__lab/reset fail closed with 405 + Allow: POST
        for (String labEp : List.of("/__lab/retry-once?session=s1", "/__lab/reset")) {
            HttpResponse<String> getResp = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + labEp)).GET().build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertEquals(405, getResp.statusCode(), "Expected 405 for GET " + labEp);
            assertEquals("POST", getResp.headers().firstValue("Allow").orElse(""));
            assertSecurityHeaders(getResp, "GET " + labEp);
        }

        // Missing, invalid, or duplicate session parameter fails closed with 400 (including /__lab/reset?session=...)
        String tooLongSession = "a".repeat(65);
        for (String badEp : List.of(
                "/__lab/retry-once",
                "/__lab/retry-once?session=",
                "/__lab/retry-once?session=bad/path",
                "/__lab/retry-once?session=" + tooLongSession,
                "/__lab/retry-once?session=a&session=b",
                "/__lab/reset?session=",
                "/__lab/reset?session=bad/path",
                "/__lab/reset?session=a&session=b"
        )) {
            HttpResponse<String> badResp = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + badEp))
                            .POST(HttpRequest.BodyPublishers.noBody()).build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertEquals(400, badResp.statusCode(), "Expected 400 for POST " + badEp);
            assertSecurityHeaders(badResp, "POST " + badEp);
        }
        assertThrows(IllegalArgumentException.class, () -> ShopDemoServer.extractQueryParam("session=%ZZ", "session"));

        HttpResponse<Void> headRetry = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/retry-once?session=s1"))
                        .method("HEAD", HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.discarding()
        );
        assertEquals(405, headRetry.statusCode());
        assertEquals("POST", headRetry.headers().firstValue("Allow").orElse(""));
        assertSecurityHeaders(headRetry, "HEAD /__lab/retry-once");

        // Deterministic HTTP 429 -> 200 -> 429 lifecycle for retry-once
        HttpResponse<String> first = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/retry-once?session=junit-session-1"))
                        .POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(429, first.statusCode());
        assertEquals("1", first.headers().firstValue("Retry-After").orElse(""));
        assertTrue(first.body().contains("\"status\":429"));
        assertTrue(first.body().contains("\"attempt\":1"));
        assertSecurityHeaders(first, "POST /__lab/retry-once #1");
        assertNoOracleLeak(first.body(), false);

        HttpResponse<String> second = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/retry-once?session=junit-session-1"))
                        .POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, second.statusCode());
        assertTrue(second.body().contains("\"ok\":true"));
        assertTrue(second.body().contains("\"attempt\":2"));
        assertSecurityHeaders(second, "POST /__lab/retry-once #2");

        // Fresh order cycle starts cleanly at 429 again and POST /__lab/reset clears pending state
        HttpResponse<String> third = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/retry-once?session=junit-session-1"))
                        .POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(429, third.statusCode());

        HttpResponse<String> reset = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/reset"))
                        .POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, reset.statusCode());
        assertTrue(reset.body().contains("\"reset\":true"));
        assertSecurityHeaders(reset, "POST /__lab/reset");

        // After reset, same session gets 429 again (not 200)
        HttpResponse<String> afterReset = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/retry-once?session=junit-session-1"))
                        .POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(429, afterReset.statusCode());

        // Session-scoped POST /__lab/reset?session=<id> resets ONLY that session, isolating concurrent workers
        assertEquals(429, client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/retry-once?session=worker-a"))
                        .POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString()
        ).statusCode());
        assertEquals(429, client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/retry-once?session=worker-b"))
                        .POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString()
        ).statusCode());
        HttpResponse<String> scopedReset = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/reset?session=worker-a"))
                        .POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, scopedReset.statusCode());
        assertEquals(429, client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/retry-once?session=worker-a"))
                        .POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString()
        ).statusCode(), "Scoped reset must reset target worker-a back to 429");
        assertEquals(200, client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/retry-once?session=worker-b"))
                        .POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString()
        ).statusCode(), "Scoped reset for worker-a must not wipe concurrent worker-b");

        // Global reset clears all pending sessions before LRU eviction check
        assertEquals(200, client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/reset"))
                        .POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString()
        ).statusCode());
        assertEquals(429, client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/retry-once?session=junit-session-1"))
                        .POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString()
        ).statusCode());

        // Bounded LRU eviction evicts only oldest entry and preserves active recent sessions (no global wipe)
        HttpResponse<String> recentFirst = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/retry-once?session=recent-survivor"))
                        .POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(429, recentFirst.statusCode());
        for (int i = 0; i < ShopDemoServer.MAX_LAB_RETRY_SESSIONS - 1; i++) {
            HttpResponse<String> filler = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/retry-once?session=filler-" + i))
                            .POST(HttpRequest.BodyPublishers.noBody()).build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertEquals(429, filler.statusCode());
        }
        // Oldest session (junit-session-1) was evicted (returns 429), while recent-survivor resolves to 200
        HttpResponse<String> recentSecond = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/retry-once?session=recent-survivor"))
                        .POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, recentSecond.statusCode(), "LRU eviction must preserve active recent sessions");
        HttpResponse<String> eldestEvicted = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/retry-once?session=junit-session-1"))
                        .POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(429, eldestEvicted.statusCode(), "LRU eviction must evict eldest session back to 429");
    }

    private static byte[] loadClasspathBytes(String path) throws Exception {
        try (InputStream in = ShopDemoServerTest.class.getResourceAsStream(path)) {
            assertTrue(in != null, "Missing classpath resource: " + path);
            return in.readAllBytes();
        }
    }

    private byte[] getBytes(String path) throws Exception {
        HttpResponse<byte[]> resp = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + path)).GET().build(),
                HttpResponse.BodyHandlers.ofByteArray()
        );
        assertEquals(200, resp.statusCode());
        return resp.body();
    }

    private static void assertNoOracleLeak(String content, boolean allowExistingHtmlComments) {
        String lower = content.toLowerCase(Locale.ROOT);
        for (String forbidden : List.of(
                "mutationprofile",
                "negativeoracle",
                "console.log",
                "window.__benchmark_",
                "d1-id-rename",
                "d2-testid-drift",
                "d3-class-layout-wrap",
                "d4-copy-label-shift",
                "d5-combined-delayed-hydration",
                "d6-checkout-total-bug",
                "\"d1\"", "\"d2\"", "\"d3\"", "\"d4\"", "\"d5\"", "\"d6\"",
                "oracle",
                "seed"
        )) {
            assertFalse(lower.contains(forbidden), "Unexpected leak marker '" + forbidden + "'");
        }
        for (String code : List.of("D1", "D2", "D3", "D4", "D5", "D6")) {
            assertFalse(content.contains(code), "Unexpected profile code '" + code + "'");
        }
        if (!allowExistingHtmlComments) {
            assertFalse(content.contains("<!--"), "Unexpected HTML comment");
        }
    }
}
