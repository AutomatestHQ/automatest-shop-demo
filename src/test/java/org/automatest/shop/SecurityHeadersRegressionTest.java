package org.automatest.shop;

import org.automatest.shop.BenchmarkConfig.MutationProfile;
import org.automatest.shop.BenchmarkConfig.NegativeOracle;
import org.automatest.shop.BenchmarkConfig.Preset;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * OWASP HTTP security-header regression gate covering every route, HTTP method, and error status.
 */
class SecurityHeadersRegressionTest {

    private static final List<String> REQUIRED_CSP_DIRECTIVES = List.of(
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
    );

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
    void owaspHeadersEnforcedAcrossAllSuccessRoutesAndApiEndpoints() throws Exception {
        List<String> okRoutes = List.of(
                "/",
                "/index.html",
                "/styles.css",
                "/app.js",
                "/theme.js",
                "/lab.js",
                "/health",
                "/healthz",
                "/api/health",
                "/api/products",
                "/api/products?category=peripherals",
                "/api/openapi.json",
                "/favicon.svg",
                "/favicon.ico",
                "/automatest-lockup-light.svg",
                "/automatest-lockup-dark.svg",
                "/fonts/caliber-duo.css",
                "/fonts/CaliberDisplay-Bold.woff2",
                "/__benchmark/ready",
                "/__benchmark/seed-state?preset=empty"
        );

        for (String route : okRoutes) {
            HttpResponse<byte[]> getResp = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + route)).GET().build(),
                    HttpResponse.BodyHandlers.ofByteArray()
            );
            assertEquals(200, getResp.statusCode(), "Expected 200 for GET " + route);
            assertStrictOwaspHeaders(getResp, "GET " + route);

            HttpResponse<Void> headResp = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + route))
                            .method("HEAD", HttpRequest.BodyPublishers.noBody())
                            .build(),
                    HttpResponse.BodyHandlers.discarding()
            );
            assertEquals(200, headResp.statusCode(), "Expected 200 for HEAD " + route);
            assertStrictOwaspHeaders(headResp, "HEAD " + route);
        }
    }

    @Test
    void owaspHeadersEnforcedAcrossAllErrorAndFaultStatuses() throws Exception {
        // 400 Bad Request
        HttpResponse<String> badCategory = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/api/products?category=invalid")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(400, badCategory.statusCode());
        assertStrictOwaspHeaders(badCategory, "400 GET /api/products?category=invalid");

        // 404 Not Found
        HttpResponse<String> notFound = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/api/orders")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(404, notFound.statusCode());
        assertStrictOwaspHeaders(notFound, "404 GET /api/orders");

        // 405 Method Not Allowed on read-only API endpoints
        for (String ep : List.of("/api/health", "/api/products", "/api/openapi.json")) {
            HttpResponse<String> postResp = client.send(
                    HttpRequest.newBuilder(URI.create(baseUrl + ep))
                            .POST(HttpRequest.BodyPublishers.ofString("{}"))
                            .build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertEquals(405, postResp.statusCode(), "Expected 405 for POST " + ep);
            assertEquals("GET, HEAD", postResp.headers().firstValue("Allow").orElse(""));
            assertStrictOwaspHeaders(postResp, "405 POST " + ep);
        }

        // 429 Too Many Requests from Wait-Lab retry-once
        HttpResponse<String> rateLimited = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/__lab/retry-once?session=owasp-hdr-check"))
                        .POST(HttpRequest.BodyPublishers.noBody())
                        .build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(429, rateLimited.statusCode());
        assertStrictOwaspHeaders(rateLimited, "429 POST /__lab/retry-once");

        // 409 Conflict & 503 Service Unavailable on locked benchmark server
        ShopDemoServer locked = new ShopDemoServer(0, new BenchmarkConfig(
                MutationProfile.NONE, NegativeOracle.NONE, Preset.FLAKY_API, 0, 100, 42L, false
        ));
        locked.start();
        try {
            String lockedBase = "http://127.0.0.1:" + locked.getPort();
            HttpResponse<String> conflict = client.send(
                    HttpRequest.newBuilder(URI.create(lockedBase + "/?lab=latency")).GET().build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertEquals(409, conflict.statusCode());
            assertStrictOwaspHeaders(conflict, "409 GET /?lab=latency");

            HttpResponse<String> fault503 = client.send(
                    HttpRequest.newBuilder(URI.create(lockedBase + "/__benchmark/probe")).GET().build(),
                    HttpResponse.BodyHandlers.ofString()
            );
            assertEquals(503, fault503.statusCode());
            assertStrictOwaspHeaders(fault503, "503 GET /__benchmark/probe");
        } finally {
            locked.stop(0);
        }
    }

    private static void assertStrictOwaspHeaders(HttpResponse<?> resp, String label) {
        String csp = resp.headers().firstValue("Content-Security-Policy").orElse("");
        for (String directive : REQUIRED_CSP_DIRECTIVES) {
            assertTrue(csp.contains(directive), label + ": missing CSP directive '" + directive + "' in: " + csp);
        }
        assertFalse(csp.contains("unsafe-inline"), label + ": CSP must forbid unsafe-inline");
        assertFalse(csp.contains("unsafe-eval"), label + ": CSP must forbid unsafe-eval");
        assertFalse(csp.contains("*"), label + ": CSP must forbid wildcard sources");
        assertFalse(csp.contains("data:"), label + ": CSP must forbid data: URIs");
        assertEquals("nosniff",
                resp.headers().firstValue("X-Content-Type-Options").orElse(""),
                label + ": missing X-Content-Type-Options: nosniff");
        assertEquals("no-referrer",
                resp.headers().firstValue("Referrer-Policy").orElse(""),
                label + ": missing Referrer-Policy: no-referrer");
        assertEquals("DENY",
                resp.headers().firstValue("X-Frame-Options").orElse(""),
                label + ": missing X-Frame-Options: DENY");
        assertEquals("camera=(), microphone=(), geolocation=()",
                resp.headers().firstValue("Permissions-Policy").orElse(""),
                label + ": missing Permissions-Policy");
        assertEquals("no-store",
                resp.headers().firstValue("Cache-Control").orElse(""),
                label + ": missing Cache-Control: no-store");
        assertTrue(resp.headers().firstValue("Server").isEmpty(),
                label + ": must not disclose Server header");
        assertTrue(resp.headers().firstValue("X-Powered-By").isEmpty(),
                label + ": must not disclose X-Powered-By header");
    }
}
