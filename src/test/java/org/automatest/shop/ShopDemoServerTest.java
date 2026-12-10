package org.automatest.shop;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Map;
import java.util.Properties;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ShopDemoServerTest {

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
    void healthEndpointReturnsExactUpPayload() throws Exception {
        HttpResponse<String> resp = client.send(
                HttpRequest.newBuilder(URI.create(baseUrl + "/health")).GET().build(),
                HttpResponse.BodyHandlers.ofString()
        );
        assertEquals(200, resp.statusCode());
        assertEquals(
                "{\"status\":\"UP\",\"app\":\"automatest-shop-demo\",\"version\":\"1.0.0\"}",
                resp.body()
        );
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
}
