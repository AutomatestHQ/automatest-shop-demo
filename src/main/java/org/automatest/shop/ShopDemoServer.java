package org.automatest.shop;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.Properties;
import java.util.concurrent.Executors;

/**
 * Zero-dependency HTTP server hosting the Automatest localStorage-only shopping demo app.
 * Binds to 0.0.0.0 so both localhost and Docker Grid containers (http://demo-app:8080) connect cleanly.
 */
public final class ShopDemoServer {

    public static final String HEALTH_JSON =
            "{\"status\":\"UP\",\"app\":\"automatest-shop-demo\",\"version\":\"1.0.0\"}";

    private static final String FAVICON_SVG =
            "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 64 64\">"
            + "<rect width=\"64\" height=\"64\" rx=\"14\" fill=\"#0F172A\"/>"
            + "<path d=\"M18 44L32 16l14 28h-7.5L32 30.5 25.5 44H18z\" fill=\"#0EA5E9\"/>"
            + "<circle cx=\"32\" cy=\"45\" r=\"4\" fill=\"#14B8A6\"/>"
            + "</svg>";

    private final HttpServer server;

    public ShopDemoServer(int port) throws IOException {
        this.server = HttpServer.create(new InetSocketAddress("0.0.0.0", port), 0);
        this.server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
        this.server.createContext("/", this::handleRequest);
    }

    public void start() {
        this.server.start();
    }

    public void stop(int delaySeconds) {
        this.server.stop(delaySeconds);
    }

    public int getPort() {
        return this.server.getAddress().getPort();
    }

    /**
     * Resolves port strictly in priority order:
     * 1. -Dport JVM system property or -Dport=<N> CLI argument
     * 2. PORT environment variable
     * 3. --port <N> or --port=<N> CLI argument
     * 4. Default 8080
     */
    public static int resolvePort(String[] args, Map<String, String> env, Properties sysProps) {
        if (sysProps != null) {
            Integer sysPort = parseValidPort(sysProps.getProperty("port"));
            if (sysPort != null) {
                return sysPort;
            }
        }
        if (args != null) {
            for (String arg : args) {
                if (arg != null && arg.startsWith("-Dport=")) {
                    Integer cliSysPort = parseValidPort(arg.substring("-Dport=".length()));
                    if (cliSysPort != null) {
                        return cliSysPort;
                    }
                }
            }
        }
        if (env != null) {
            Integer envPort = parseValidPort(env.get("PORT"));
            if (envPort != null) {
                return envPort;
            }
        }
        if (args != null) {
            for (int i = 0; i < args.length; i++) {
                String arg = args[i];
                if ("--port".equals(arg) && i + 1 < args.length) {
                    Integer cliPort = parseValidPort(args[i + 1]);
                    if (cliPort != null) {
                        return cliPort;
                    }
                } else if (arg != null && arg.startsWith("--port=")) {
                    Integer cliPort = parseValidPort(arg.substring("--port=".length()));
                    if (cliPort != null) {
                        return cliPort;
                    }
                }
            }
        }
        return 8080;
    }

    private static Integer parseValidPort(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            int parsed = Integer.parseInt(raw.trim());
            if (parsed >= 0 && parsed <= 65535) {
                return parsed;
            }
        } catch (NumberFormatException ignored) {
            // Fall through to next source
        }
        return null;
    }

    private void handleRequest(HttpExchange exchange) throws IOException {
        try {
            String method = exchange.getRequestMethod();
            if (!"GET".equalsIgnoreCase(method) && !"HEAD".equalsIgnoreCase(method)) {
                sendBytes(exchange, 405, "text/plain; charset=utf-8",
                        "Method Not Allowed".getBytes(StandardCharsets.UTF_8), method);
                return;
            }

            String path = exchange.getRequestURI().getPath();
            if (path == null || path.isEmpty()) {
                path = "/";
            }

            switch (path) {
                case "/health" -> sendBytes(
                        exchange,
                        200,
                        "application/json; charset=utf-8",
                        HEALTH_JSON.getBytes(StandardCharsets.UTF_8),
                        method
                );
                case "/", "/index.html" -> serveClasspathAsset(
                        exchange, "/static/index.html", "text/html; charset=utf-8", method);
                case "/styles.css" -> serveClasspathAsset(
                        exchange, "/static/styles.css", "text/css; charset=utf-8", method);
                case "/app.js" -> serveClasspathAsset(
                        exchange, "/static/app.js", "application/javascript; charset=utf-8", method);
                case "/favicon.ico" -> sendBytes(
                        exchange,
                        200,
                        "image/svg+xml; charset=utf-8",
                        FAVICON_SVG.getBytes(StandardCharsets.UTF_8),
                        method
                );
                default -> sendBytes(
                        exchange,
                        404,
                        "text/plain; charset=utf-8",
                        "Not Found".getBytes(StandardCharsets.UTF_8),
                        method
                );
            }
        } finally {
            exchange.close();
        }
    }

    private void serveClasspathAsset(
            HttpExchange exchange,
            String resourcePath,
            String contentType,
            String method
    ) throws IOException {
        try (InputStream in = ShopDemoServer.class.getResourceAsStream(resourcePath)) {
            if (in == null) {
                sendBytes(exchange, 404, "text/plain; charset=utf-8",
                        "Asset Not Found".getBytes(StandardCharsets.UTF_8), method);
                return;
            }
            byte[] payload = in.readAllBytes();
            sendBytes(exchange, 200, contentType, payload, method);
        }
    }

    private void sendBytes(
            HttpExchange exchange,
            int status,
            String contentType,
            byte[] body,
            String method
    ) throws IOException {
        exchange.getResponseHeaders().set("Content-Type", contentType);
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        if ("HEAD".equalsIgnoreCase(method)) {
            exchange.sendResponseHeaders(status, -1);
            return;
        }
        exchange.sendResponseHeaders(status, body.length);
        try (OutputStream os = exchange.getResponseBody()) {
            os.write(body);
        }
    }

    public static void main(String[] args) throws IOException {
        int port = resolvePort(args, System.getenv(), System.getProperties());
        ShopDemoServer app = new ShopDemoServer(port);
        Runtime.getRuntime().addShutdownHook(new Thread(() -> app.stop(0), "shutdown-hook"));
        app.start();
        System.out.printf("Automatest Demo Shop listening on http://0.0.0.0:%d%n", app.getPort());
    }
}
