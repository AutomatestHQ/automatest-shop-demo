package org.automatest.shop;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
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

    static final String RUNTIME_SCRIPT_PATH = "/__benchmark/runtime.js";
    private static final String RUNTIME_SCRIPT_TAG =
            "  <script src=\"" + RUNTIME_SCRIPT_PATH + "\"></script>\n";

    private final HttpServer server;
    private final byte[] indexHtmlBytes;
    private final byte[] stylesCssBytes;
    private final byte[] appJsBytes;
    private final byte[] faviconSvgBytes;
    private final byte[] caliberDuoCssBytes;
    private final byte[] caliberDisplayBoldBytes;
    private final byte[] caliberDisplaySemiBoldBytes;
    private final byte[] caliberTextMediumBytes;
    private final byte[] caliberTextRegularBytes;
    private final byte[] lockupLightSvgBytes;
    private final byte[] lockupDarkSvgBytes;
    private final byte[] runtimeJsBytes;

    public ShopDemoServer(int port) throws IOException {
        this(port, BenchmarkConfig.disabled());
    }

    public ShopDemoServer(int port, BenchmarkConfig benchmarkConfig) throws IOException {
        BenchmarkConfig config = benchmarkConfig != null ? benchmarkConfig : BenchmarkConfig.disabled();
        byte[] rawIndexHtml = loadClasspathAsset("/static/index.html");
        this.stylesCssBytes = loadClasspathAsset("/static/styles.css");
        this.appJsBytes = loadClasspathAsset("/static/app.js");
        this.faviconSvgBytes = loadClasspathAsset("/static/favicon.svg");
        this.caliberDuoCssBytes = loadClasspathAsset("/static/fonts/caliber-duo.css");
        this.caliberDisplayBoldBytes = loadClasspathAsset("/static/fonts/CaliberDisplay-Bold.woff2");
        this.caliberDisplaySemiBoldBytes = loadClasspathAsset("/static/fonts/CaliberDisplay-SemiBold.woff2");
        this.caliberTextMediumBytes = loadClasspathAsset("/static/fonts/CaliberText-Medium.woff2");
        this.caliberTextRegularBytes = loadClasspathAsset("/static/fonts/CaliberText-Regular.woff2");
        this.lockupLightSvgBytes = loadClasspathAsset("/static/automatest-lockup-light.svg");
        this.lockupDarkSvgBytes = loadClasspathAsset("/static/automatest-lockup-dark.svg");

        if (config.isActive()) {
            this.runtimeJsBytes = BenchmarkRuntimeScript.generate(config);
            this.indexHtmlBytes = injectRuntimeScript(rawIndexHtml);
        } else {
            this.runtimeJsBytes = null;
            this.indexHtmlBytes = rawIndexHtml;
        }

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
                case "/health", "/healthz" -> sendBytes(
                        exchange,
                        200,
                        "application/json; charset=utf-8",
                        HEALTH_JSON.getBytes(StandardCharsets.UTF_8),
                        method
                );
                case "/", "/index.html" -> sendBytes(
                        exchange,
                        200,
                        "text/html; charset=utf-8",
                        indexHtmlBytes,
                        method
                );
                case "/styles.css" -> sendBytes(
                        exchange,
                        200,
                        "text/css; charset=utf-8",
                        stylesCssBytes,
                        method
                );
                case "/app.js" -> sendBytes(
                        exchange,
                        200,
                        "application/javascript; charset=utf-8",
                        appJsBytes,
                        method
                );
                case RUNTIME_SCRIPT_PATH -> {
                    if (runtimeJsBytes == null) {
                        sendNotFound(exchange, method);
                    } else {
                        sendBytes(
                                exchange,
                                200,
                                "application/javascript; charset=utf-8",
                                runtimeJsBytes,
                                method
                        );
                    }
                }
                case "/favicon.ico", "/favicon.svg" -> sendBytes(
                        exchange,
                        200,
                        "image/svg+xml; charset=utf-8",
                        faviconSvgBytes,
                        method
                );
                case "/fonts/caliber-duo.css" -> sendBytes(
                        exchange,
                        200,
                        "text/css; charset=utf-8",
                        caliberDuoCssBytes,
                        method
                );
                case "/fonts/CaliberDisplay-Bold.woff2" -> sendBytes(
                        exchange,
                        200,
                        "font/woff2",
                        caliberDisplayBoldBytes,
                        method
                );
                case "/fonts/CaliberDisplay-SemiBold.woff2" -> sendBytes(
                        exchange,
                        200,
                        "font/woff2",
                        caliberDisplaySemiBoldBytes,
                        method
                );
                case "/fonts/CaliberText-Medium.woff2" -> sendBytes(
                        exchange,
                        200,
                        "font/woff2",
                        caliberTextMediumBytes,
                        method
                );
                case "/fonts/CaliberText-Regular.woff2" -> sendBytes(
                        exchange,
                        200,
                        "font/woff2",
                        caliberTextRegularBytes,
                        method
                );
                case "/automatest-lockup-light.svg" -> sendBytes(
                        exchange,
                        200,
                        "image/svg+xml; charset=utf-8",
                        lockupLightSvgBytes,
                        method
                );
                case "/automatest-lockup-dark.svg" -> sendBytes(
                        exchange,
                        200,
                        "image/svg+xml; charset=utf-8",
                        lockupDarkSvgBytes,
                        method
                );
                default -> sendNotFound(exchange, method);
            }
        } finally {
            exchange.close();
        }
    }

    private static byte[] injectRuntimeScript(byte[] rawIndexHtml) {
        String html = new String(rawIndexHtml, StandardCharsets.UTF_8);
        int bodyCloseIdx = html.toLowerCase(Locale.ROOT).lastIndexOf("</body>");
        if (bodyCloseIdx < 0) {
            throw new IllegalStateException("Missing </body> marker in /static/index.html");
        }
        String injected = html.substring(0, bodyCloseIdx)
                + RUNTIME_SCRIPT_TAG
                + html.substring(bodyCloseIdx);
        return injected.getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] loadClasspathAsset(String resourcePath) throws IOException {
        try (InputStream in = ShopDemoServer.class.getResourceAsStream(resourcePath)) {
            if (in == null) {
                throw new IOException("Missing classpath asset: " + resourcePath);
            }
            return in.readAllBytes();
        }
    }

    private void sendNotFound(HttpExchange exchange, String method) throws IOException {
        sendBytes(exchange, 404, "text/plain; charset=utf-8",
                "Not Found".getBytes(StandardCharsets.UTF_8), method);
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

    static String buildManifest(BenchmarkConfig config) throws IOException {
        byte[] indexBytes = loadClasspathAsset("/static/index.html");
        byte[] appJs = loadClasspathAsset("/static/app.js");
        byte[] stylesCss = loadClasspathAsset("/static/styles.css");
        byte[] runtimeJs = config.isActive() ? BenchmarkRuntimeScript.generate(config) : null;
        return config.buildManifestJson(indexBytes, appJs, stylesCss, runtimeJs);
    }

    public static void main(String[] args) throws IOException {
        BenchmarkConfig config;
        try {
            config = BenchmarkConfig.parse(args, System.getenv(), System.getProperties());
        } catch (IllegalArgumentException ex) {
            System.err.println("Invalid benchmark configuration: " + ex.getMessage());
            System.exit(2);
            return;
        }

        if (config.printManifest()) {
            System.out.print(buildManifest(config));
            return;
        }

        int port = resolvePort(args, System.getenv(), System.getProperties());
        ShopDemoServer app = new ShopDemoServer(port, config);
        Runtime.getRuntime().addShutdownHook(new Thread(() -> app.stop(0), "shutdown-hook"));
        app.start();
        System.out.printf("Automatest Demo Shop listening on http://0.0.0.0:%d%n", app.getPort());
    }
}
