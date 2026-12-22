package org.automatest.shop;

import org.automatest.shop.BenchmarkConfig.MutationProfile;
import org.automatest.shop.BenchmarkConfig.NegativeOracle;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ShopDemoServerTest {

    // SHA-256 digests of the untouched v1.0.0 static assets.
    private static final String V1_INDEX_SHA256 =
            "1390c5ced72157350920004086f49f30ca4ccaeb63e80ed8dbda5199f9d0bba7";
    private static final String V1_APP_JS_SHA256 =
            "cbe6301d04b7de6f54530bc691929bf6df0ac91d45676a0c4275f82458afc834";
    private static final String V1_STYLES_SHA256 =
            "243c9ac4fc2c37b5e78700899b3f32bbbf6be1b97bc4f04eef712b6b8851e6df";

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
    void zeroFlagStaticAssetsMatchV100DigestsAndDisableRuntimeEndpoint() throws Exception {
        assertEquals(V1_INDEX_SHA256, BenchmarkConfig.sha256Hex(getBytes("/")));
        assertEquals(V1_APP_JS_SHA256, BenchmarkConfig.sha256Hex(getBytes("/app.js")));
        assertEquals(V1_STYLES_SHA256, BenchmarkConfig.sha256Hex(getBytes("/styles.css")));

        HttpResponse<String> runtimeResp = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__benchmark/runtime.js")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(404, runtimeResp.statusCode());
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
                "data-testid=\"clear-orders-btn\""
        )) {
            assertTrue(html.contains(marker), "Missing HTML marker: " + marker);
        }

        HttpResponse<String> cssResp = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/styles.css")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, cssResp.statusCode());
        assertTrue(cssResp.body().contains("min-height: 380px"));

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
        assertTrue(manifestA.contains(V1_INDEX_SHA256));
        assertTrue(manifestA.contains(V1_APP_JS_SHA256));
        assertTrue(manifestA.contains(V1_STYLES_SHA256));
        assertTrue(manifestA.contains(BenchmarkConfig.sha256Hex(rtA)));

        String offManifest = ShopDemoServer.buildManifest(BenchmarkConfig.disabled());
        assertTrue(offManifest.contains("\"active\": false"));
        assertTrue(offManifest.contains("\"runtimeScriptSha256\": null"));
        assertTrue(offManifest.contains("\"seed\": null"));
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
