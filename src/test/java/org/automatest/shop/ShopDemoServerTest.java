package org.automatest.shop;

import org.automatest.shop.BenchmarkConfig.MutationProfile;
import org.automatest.shop.BenchmarkConfig.NegativeOracle;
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
        assertTrue(html.contains("<link rel=\"stylesheet\" href=\"/fonts/caliber-duo.css\">"));
        assertTrue(html.contains("<link rel=\"stylesheet\" href=\"/styles.css\">"));
        assertTrue(html.contains("<script src=\"/app.js\"></script>"));
        assertTrue(html.contains("/automatest-lockup-light.svg"));
        assertTrue(html.contains("/automatest-lockup-dark.svg"));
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
