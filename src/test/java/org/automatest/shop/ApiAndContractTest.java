package org.automatest.shop;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Contract tests for /api/health, /api/products, /api/openapi.json, window.__automatestReset(),
 * and the machine-checked capstone locator-contract.json manifest.
 */
class ApiAndContractTest {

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
    void apiHealthReturnsExactHealthJsonPayload() throws Exception {
        HttpResponse<String> resp = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/api/health")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, resp.statusCode());
        assertEquals("application/json; charset=utf-8",
                resp.headers().firstValue("Content-Type").orElse(""));
        assertEquals(ShopDemoServer.HEALTH_JSON, resp.body());
    }

    @Test
    void apiProductsMatchesFrozenAppJsCatalogAndFiltersDeterministically() throws Exception {
        HttpResponse<String> allResp = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/api/products")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, allResp.statusCode());
        assertEquals("application/json; charset=utf-8",
                allResp.headers().firstValue("Content-Type").orElse(""));
        String body = allResp.body();
        assertTrue(body.contains("\"count\":12"));
        assertTrue(body.contains("\"currency\":\"USD\""));

        String appJs = loadClasspathText("/static/app.js");
        assertEquals(12, ProductCatalog.all().size());
        for (ProductCatalog.Product product : ProductCatalog.all()) {
            assertTrue(body.contains("\"slug\":" + BenchmarkConfig.jsonString(product.slug())),
                    "Missing slug in /api/products: " + product.slug());
            assertTrue(body.contains("\"title\":" + BenchmarkConfig.jsonString(product.title())),
                    "Missing title in /api/products: " + product.title());
            assertTrue(body.contains("\"formattedPrice\":" + BenchmarkConfig.jsonString(product.formattedPrice())),
                    "Missing formattedPrice in /api/products: " + product.formattedPrice());
            assertTrue(body.contains("\"sku\":" + BenchmarkConfig.jsonString(product.sku())),
                    "Missing sku in /api/products: " + product.sku());
            assertTrue(appJs.contains("slug: \"" + product.slug() + "\""),
                    "Catalog slug drift against app.js: " + product.slug());
            assertTrue(appJs.contains("title: \"" + product.title() + "\""),
                    "Catalog title drift against app.js: " + product.title());
            assertTrue(appJs.contains("category: \"" + product.category() + "\""),
                    "Catalog category drift against app.js: " + product.category());
            assertTrue(appJs.contains("sku: \"" + product.sku() + "\""),
                    "Catalog sku drift against app.js: " + product.sku());
            assertTrue(appJs.contains(String.format(java.util.Locale.ROOT, "price: %.2f", product.price())),
                    "Catalog price drift against app.js: " + product.slug());
            assertTrue(appJs.contains(product.description()),
                    "Catalog description drift against app.js: " + product.slug());
        }

        // Category filtering
        HttpResponse<String> displaysResp = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/api/products?category=displays")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, displaysResp.statusCode());
        assertTrue(displaysResp.body().contains("\"count\":3"));
        assertTrue(displaysResp.body().contains("\"slug\":\"4k-monitor\""));
        assertFalse(displaysResp.body().contains("\"slug\":\"mechanical-keyboard\""));

        HttpResponse<String> ergonomicsResp = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/api/products?category=ERGONOMICS")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, ergonomicsResp.statusCode());
        assertTrue(ergonomicsResp.body().contains("\"count\":4"));

        HttpResponse<String> allFilterResp = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/api/products?category=all")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, allFilterResp.statusCode());
        assertEquals(body, allFilterResp.body());

        // Fail-closed invalid, blank, duplicate, or control-char category params (with bounded reflection)
        String overlong = "x".repeat(200);
        for (String badQuery : List.of(
                "category=bogus",
                "category=",
                "category=displays&category=ergonomics",
                "category=bad%0Aline",
                "category=" + overlong
        )) {
            HttpResponse<String> bad = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + "/api/products?" + badQuery)).GET().build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertEquals(400, bad.statusCode(), "Expected 400 for /api/products?" + badQuery);
            assertFalse(bad.body().contains("\n"), "Error JSON must escape control characters");
            assertTrue(bad.body().length() < 200, "Error JSON must truncate overlong category values");
        }

        // RFC 9110 Allow headers on 405 Method Not Allowed
        HttpResponse<String> getReset = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__benchmark/reset")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(405, getReset.statusCode());
        assertEquals("POST", getReset.headers().firstValue("Allow").orElse(""));

        HttpResponse<String> postHealth = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/health"))
                        .POST(HttpRequest.BodyPublishers.noBody()).build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(405, postHealth.statusCode());
        assertEquals("GET, HEAD", postHealth.headers().firstValue("Allow").orElse(""));
    }

    @Test
    void apiOpenApiSpecDocumentsAllPublicReadOnlyEndpoints() throws Exception {
        HttpResponse<String> resp = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/api/openapi.json")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, resp.statusCode());
        assertEquals("application/json; charset=utf-8",
                resp.headers().firstValue("Content-Type").orElse(""));
        String spec = resp.body();
        assertTrue(spec.contains("\"openapi\": \"3.1.0\""));
        assertTrue(spec.contains("\"title\": \"Automatest Demo Shop API\""));
        for (String documentedPath : List.of(
                "\"/api/health\"",
                "\"/api/products\"",
                "\"/api/openapi.json\"",
                "\"/health\"",
                "\"/healthz\""
        )) {
            assertTrue(spec.contains(documentedPath), "OpenAPI spec missing path " + documentedPath);
        }
        assertTrue(spec.contains("\"HealthResponse\""));
        assertTrue(spec.contains("\"ProductCatalogResponse\""));
        assertTrue(spec.contains("\"Product\""));
        assertTrue(spec.contains("\"ErrorResponse\""));
        assertTrue(spec.contains("window.__automatestReset()"));
    }

    @Test
    void locatorContractManifestMatchesLiveHtmlAppJsAndCatalog() throws Exception {
        Path contractPath = Path.of("locator-contract.json");
        assertTrue(Files.isRegularFile(contractPath), "Missing locator-contract.json at repository root");
        String contractJson = Files.readString(contractPath, StandardCharsets.UTF_8);

        assertTrue(contractJson.contains("\"schema\": \"automatest-shop-demo.locator-contract/v1\""));
        assertTrue(contractJson.contains("\"consumer\": \"AutomatestHQ/automatest-selenium-webdriver-course\""));
        assertTrue(contractJson.contains("\"tagProtectionRulesetId\": 30525109"));

        String html = loadClasspathText("/static/index.html");
        String appJs = loadClasspathText("/static/app.js");
        String themeJs = loadClasspathText("/static/theme.js");

        // Verify window.__automatestReset helper is exported in theme.js
        assertTrue(themeJs.contains("window.__automatestReset = resetClientState;"),
                "theme.js must export deterministic window.__automatestReset()");

        // Every localStorage key in locator-contract.json must exist in app.js
        for (String key : List.of("automatest_user", "automatest_cart", "automatest_orders")) {
            assertTrue(contractJson.contains("\"" + key + "\""), "Contract missing storage key: " + key);
            assertTrue(appJs.contains("\"" + key + "\""), "app.js missing storage key: " + key);
        }

        // Every static testId and paired id in locator-contract.json must exist in index.html
        Matcher testIdMatcher = Pattern.compile("\"testId\"\\s*:\\s*\"([^\"]+)\"").matcher(contractJson);
        List<String> staticTestIds = new ArrayList<>();
        while (testIdMatcher.find()) {
            staticTestIds.add(testIdMatcher.group(1));
        }
        assertTrue(staticTestIds.size() >= 35,
                "Expected >= 35 pinned static data-testid locators, found " + staticTestIds.size());
        for (String testId : staticTestIds) {
            assertTrue(html.contains("data-testid=\"" + testId + "\""),
                    "index.html missing pinned data-testid from locator-contract.json: " + testId);
        }

        Matcher idMatcher = Pattern.compile("\"id\"\\s*:\\s*\"([^\"]+)\"").matcher(contractJson);
        List<String> staticIds = new ArrayList<>();
        while (idMatcher.find()) {
            staticIds.add(idMatcher.group(1));
        }
        assertTrue(staticIds.size() >= 30,
                "Expected >= 30 pinned static id locators, found " + staticIds.size());
        for (String id : staticIds) {
            assertTrue(html.contains("id=\"" + id + "\""),
                    "index.html missing pinned id from locator-contract.json: " + id);
        }

        // Every product slug in ProductCatalog must be pinned in locator-contract.json
        for (ProductCatalog.Product product : ProductCatalog.all()) {
            assertTrue(contractJson.contains("\"" + product.slug() + "\""),
                    "locator-contract.json missing product slug: " + product.slug());
        }

        // Every dynamic template prefix must be emitted by app.js
        for (String dynamicPrefix : List.of(
                "data-testid=\"product-card-",
                "data-testid=\"title-",
                "data-testid=\"price-",
                "data-testid=\"add-to-cart-",
                "data-testid=\"cart-item-",
                "data-testid=\"cart-title-",
                "data-testid=\"cart-qty-",
                "data-testid=\"qty-dec-",
                "data-testid=\"qty-inc-",
                "data-testid=\"remove-item-",
                "data-testid=\"order-row\"",
                "data-testid=\"order-row-id\"",
                "data-testid=\"order-row-status\"",
                "data-testid=\"order-row-total\""
        )) {
            assertTrue(appJs.contains(dynamicPrefix), "app.js missing dynamic locator template: " + dynamicPrefix);
        }
    }

    private static String loadClasspathText(String path) throws Exception {
        try (InputStream in = ApiAndContractTest.class.getResourceAsStream(path)) {
            assertTrue(in != null, "Missing classpath resource: " + path);
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }
}
