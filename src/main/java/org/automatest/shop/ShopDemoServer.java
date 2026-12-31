package org.automatest.shop;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Pattern;

/**
 * Zero-dependency HTTP server hosting the Automatest localStorage-only shopping demo app.
 * Binds to 0.0.0.0 so both localhost and Docker Grid containers (http://demo-app:8080) connect cleanly.
 */
public final class ShopDemoServer {

    public static final String HEALTH_JSON =
            "{\"status\":\"UP\",\"app\":\"automatest-shop-demo\",\"version\":\"1.0.0\"}";

    public static final String CONTENT_SECURITY_POLICY =
            "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; "
                    + "font-src 'self'; connect-src 'self'; object-src 'none'; "
                    + "base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
    public static final String X_CONTENT_TYPE_OPTIONS = "nosniff";
    public static final String REFERRER_POLICY = "no-referrer";
    public static final String X_FRAME_OPTIONS = "DENY";
    public static final String PERMISSIONS_POLICY = "camera=(), microphone=(), geolocation=()";

    static final String RUNTIME_SCRIPT_PATH = "/__benchmark/runtime.js";
    static final String READY_PATH = "/__benchmark/ready";
    static final String RESET_PATH = "/__benchmark/reset";
    static final String PROBE_PATH = "/__benchmark/probe";
    static final String SEED_STATE_PATH = "/__benchmark/seed-state";
    static final String LAB_RETRY_ONCE_PATH = "/__lab/retry-once";
    static final String LAB_RESET_PATH = "/__lab/reset";
    static final String API_HEALTH_PATH = "/api/health";
    static final String API_PRODUCTS_PATH = "/api/products";
    static final String API_OPENAPI_PATH = "/api/openapi.json";

    private static final Set<String> ALLOWED_LAB_MODES =
            Set.of("latency", "stale-dom", "retry-once", "off", "none", "reset");
    private static final Pattern LAB_SESSION_PATTERN = Pattern.compile("^[A-Za-z0-9_-]{1,64}$");
    static final int MAX_LAB_RETRY_SESSIONS = 512;

    private static final String RUNTIME_SCRIPT_TAG =
            "  <script src=\"" + RUNTIME_SCRIPT_PATH + "\"></script>\n";

    private final HttpServer server;
    private final BenchmarkConfig serverConfig;
    private final byte[] rawIndexHtmlBytes;
    private final byte[] indexHtmlBytes;
    private final byte[] stylesCssBytes;
    private final byte[] appJsBytes;
    private final byte[] themeJsBytes;
    private final byte[] labJsBytes;
    private final byte[] faviconSvgBytes;
    private final byte[] caliberDuoCssBytes;
    private final byte[] caliberDisplayBoldBytes;
    private final byte[] caliberDisplaySemiBoldBytes;
    private final byte[] caliberTextMediumBytes;
    private final byte[] caliberTextRegularBytes;
    private final byte[] lockupLightSvgBytes;
    private final byte[] lockupDarkSvgBytes;
    private final byte[] openApiJsonBytes;
    private final byte[] runtimeJsBytes;
    private final AtomicLong probeSequence = new AtomicLong(0);
    private final AtomicLong stateEpoch = new AtomicLong(0);
    private final Map<String, Integer> labRetryAttempts = new LinkedHashMap<>(64, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Integer> eldest) {
            return size() > MAX_LAB_RETRY_SESSIONS;
        }
    };

    public ShopDemoServer(int port) throws IOException {
        this(port, BenchmarkConfig.disabled());
    }

    public ShopDemoServer(int port, BenchmarkConfig benchmarkConfig) throws IOException {
        BenchmarkConfig config = benchmarkConfig != null ? benchmarkConfig : BenchmarkConfig.disabled();
        this.serverConfig = config;
        this.rawIndexHtmlBytes = loadClasspathAsset("/static/index.html");
        this.stylesCssBytes = loadClasspathAsset("/static/styles.css");
        this.appJsBytes = loadClasspathAsset("/static/app.js");
        this.themeJsBytes = loadClasspathAsset("/static/theme.js");
        this.labJsBytes = loadClasspathAsset("/static/lab.js");
        this.faviconSvgBytes = loadClasspathAsset("/static/favicon.svg");
        this.caliberDuoCssBytes = loadClasspathAsset("/static/fonts/caliber-duo.css");
        this.caliberDisplayBoldBytes = loadClasspathAsset("/static/fonts/CaliberDisplay-Bold.woff2");
        this.caliberDisplaySemiBoldBytes = loadClasspathAsset("/static/fonts/CaliberDisplay-SemiBold.woff2");
        this.caliberTextMediumBytes = loadClasspathAsset("/static/fonts/CaliberText-Medium.woff2");
        this.caliberTextRegularBytes = loadClasspathAsset("/static/fonts/CaliberText-Regular.woff2");
        this.lockupLightSvgBytes = loadClasspathAsset("/static/automatest-lockup-light.svg");
        this.lockupDarkSvgBytes = loadClasspathAsset("/static/automatest-lockup-dark.svg");
        this.openApiJsonBytes = loadClasspathAsset("/static/openapi.json");

        if (config.isActive()) {
            this.runtimeJsBytes = BenchmarkRuntimeScript.generate(config);
            this.indexHtmlBytes = injectRuntimeScript(this.rawIndexHtmlBytes, RUNTIME_SCRIPT_PATH);
        } else {
            this.runtimeJsBytes = null;
            this.indexHtmlBytes = this.rawIndexHtmlBytes;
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
            String path = exchange.getRequestURI().getPath();
            if (path == null || path.isEmpty()) {
                path = "/";
            }

            if (RESET_PATH.equals(path)) {
                if (!"POST".equalsIgnoreCase(method)) {
                    exchange.getResponseHeaders().set("Allow", "POST");
                    sendMethodNotAllowed(exchange, method);
                    return;
                }
                probeSequence.set(0);
                synchronized (labRetryAttempts) {
                    labRetryAttempts.clear();
                }
                long epoch = stateEpoch.incrementAndGet();
                String payload = "{\"reset\":true,\"stateEpoch\":" + epoch + ",\"seq\":0}";
                sendBytes(exchange, 200, "application/json; charset=utf-8",
                        payload.getBytes(StandardCharsets.UTF_8), method);
                return;
            }

            if (LAB_RESET_PATH.equals(path)) {
                if (!"POST".equalsIgnoreCase(method)) {
                    exchange.getResponseHeaders().set("Allow", "POST");
                    sendMethodNotAllowed(exchange, method);
                    return;
                }
                if (serverConfig.isActive()) {
                    sendConflict(exchange, method, "Server benchmark profile is locked");
                    return;
                }
                handleLabReset(exchange, method, exchange.getRequestURI().getRawQuery());
                return;
            }

            if (LAB_RETRY_ONCE_PATH.equals(path)) {
                if (!"POST".equalsIgnoreCase(method)) {
                    exchange.getResponseHeaders().set("Allow", "POST");
                    sendMethodNotAllowed(exchange, method);
                    return;
                }
                if (serverConfig.isActive()) {
                    sendConflict(exchange, method, "Server benchmark profile is locked");
                    return;
                }
                handleLabRetryOnce(exchange, method, exchange.getRequestURI().getRawQuery());
                return;
            }

            if (!"GET".equalsIgnoreCase(method) && !"HEAD".equalsIgnoreCase(method)) {
                exchange.getResponseHeaders().set("Allow", "GET, HEAD");
                sendMethodNotAllowed(exchange, method);
                return;
            }

            String rawQuery = exchange.getRequestURI().getRawQuery();

            switch (path) {
                case "/health", "/healthz", API_HEALTH_PATH -> sendBytes(
                        exchange,
                        200,
                        "application/json; charset=utf-8",
                        HEALTH_JSON.getBytes(StandardCharsets.UTF_8),
                        method
                );
                case API_PRODUCTS_PATH -> handleApiProducts(exchange, method, rawQuery);
                case API_OPENAPI_PATH -> sendBytes(
                        exchange,
                        200,
                        "application/json; charset=utf-8",
                        openApiJsonBytes,
                        method
                );
                case READY_PATH -> {
                    String payload = "{\"ready\":true,\"stateEpoch\":" + stateEpoch.get() + "}";
                    sendBytes(
                            exchange,
                            200,
                            "application/json; charset=utf-8",
                            payload.getBytes(StandardCharsets.UTF_8),
                            method
                    );
                }
                case SEED_STATE_PATH -> handleSeedState(exchange, method, rawQuery);
                case PROBE_PATH -> handleProbe(exchange, method, rawQuery);
                case "/", "/index.html" -> handleIndexHtml(exchange, method, rawQuery);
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
                case "/theme.js" -> sendBytes(
                        exchange,
                        200,
                        "application/javascript; charset=utf-8",
                        themeJsBytes,
                        method
                );
                case "/lab.js" -> sendBytes(
                        exchange,
                        200,
                        "application/javascript; charset=utf-8",
                        labJsBytes,
                        method
                );
                case RUNTIME_SCRIPT_PATH -> handleRuntimeScript(exchange, method, rawQuery);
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

    private void handleApiProducts(HttpExchange exchange, String method, String rawQuery) throws IOException {
        String category;
        try {
            category = extractQueryParam(rawQuery, "category");
            var products = ProductCatalog.filterByCategory(category);
            String json = ProductCatalog.toJson(products);
            sendBytes(
                    exchange,
                    200,
                    "application/json; charset=utf-8",
                    json.getBytes(StandardCharsets.UTF_8),
                    method
            );
        } catch (IllegalArgumentException ex) {
            sendBadRequest(exchange, method, ex.getMessage());
        }
    }

    private void handleIndexHtml(HttpExchange exchange, String method, String rawQuery) throws IOException {
        String labMode;
        try {
            labMode = validateLabQueryParam(rawQuery);
        } catch (IllegalArgumentException ex) {
            sendBadRequest(exchange, method, ex.getMessage());
            return;
        }
        if (labMode != null && serverConfig.isActive()) {
            sendConflict(exchange, method, "Server benchmark profile is locked");
            return;
        }
        BenchmarkConfig queryConfig;
        try {
            queryConfig = BenchmarkConfig.parseQuery(rawQuery);
        } catch (IllegalArgumentException ex) {
            sendBadRequest(exchange, method, ex.getMessage());
            return;
        }
        if (labMode != null && queryConfig != null) {
            sendBadRequest(exchange, method,
                    "Cannot combine ?lab= Wait-Lab mode with ?bench_* benchmark query parameters");
            return;
        }
        if (queryConfig == null) {
            sendBytes(exchange, 200, "text/html; charset=utf-8", indexHtmlBytes, method);
            return;
        }
        if (serverConfig.isActive()) {
            sendConflict(exchange, method, "Server benchmark profile is locked");
            return;
        }
        byte[] body = queryConfig.isActive()
                ? injectRuntimeScript(rawIndexHtmlBytes, RUNTIME_SCRIPT_PATH + "?" + queryConfig.toCanonicalQuery())
                : rawIndexHtmlBytes;
        sendBytes(exchange, 200, "text/html; charset=utf-8", body, method);
    }

    static String validateLabQueryParam(String rawQuery) {
        String rawLab = extractQueryParam(rawQuery, "lab");
        if (rawLab == null) {
            return null;
        }
        String normalized = rawLab.trim().toLowerCase(Locale.ROOT);
        if (normalized.isEmpty() || !ALLOWED_LAB_MODES.contains(normalized)) {
            throw new IllegalArgumentException(
                    "Invalid lab preset: " + rawLab + " (expected latency|stale-dom|retry-once|off|none|reset)");
        }
        return normalized;
    }

    private void handleLabReset(HttpExchange exchange, String method, String rawQuery) throws IOException {
        String session;
        try {
            session = extractQueryParam(rawQuery, "session");
        } catch (IllegalArgumentException ex) {
            sendBadRequest(exchange, method, ex.getMessage());
            return;
        }
        if (session != null) {
            if (!LAB_SESSION_PATTERN.matcher(session).matches()) {
                sendBadRequest(exchange, method,
                        "Invalid session parameter (expected 1..64 alphanumeric, '_' or '-' chars)");
                return;
            }
            synchronized (labRetryAttempts) {
                labRetryAttempts.remove(session);
            }
        } else {
            synchronized (labRetryAttempts) {
                labRetryAttempts.clear();
            }
        }
        sendBytes(exchange, 200, "application/json; charset=utf-8",
                "{\"reset\":true}".getBytes(StandardCharsets.UTF_8), method);
    }

    private void handleLabRetryOnce(HttpExchange exchange, String method, String rawQuery) throws IOException {
        String session;
        try {
            session = extractQueryParam(rawQuery, "session");
        } catch (IllegalArgumentException ex) {
            sendBadRequest(exchange, method, ex.getMessage());
            return;
        }
        if (session == null || !LAB_SESSION_PATTERN.matcher(session).matches()) {
            sendBadRequest(exchange, method,
                    "Invalid or missing session parameter (expected 1..64 alphanumeric, '_' or '-' chars)");
            return;
        }

        boolean firstAttempt;
        synchronized (labRetryAttempts) {
            if (labRetryAttempts.containsKey(session)) {
                labRetryAttempts.remove(session);
                firstAttempt = false;
            } else {
                labRetryAttempts.put(session, 1);
                firstAttempt = true;
            }
        }
        if (firstAttempt) {
            exchange.getResponseHeaders().set("Retry-After", "1");
            String body = "{\"ok\":false,\"status\":429,\"attempt\":1,\"retryAfterSeconds\":1,"
                    + "\"message\":\"Rate limited (HTTP 429). Please retry confirming your order.\"}";
            sendBytes(exchange, 429, "application/json; charset=utf-8",
                    body.getBytes(StandardCharsets.UTF_8), method);
            return;
        }

        String body = "{\"ok\":true,\"status\":200,\"attempt\":2,\"message\":\"Checkout permitted.\"}";
        sendBytes(exchange, 200, "application/json; charset=utf-8",
                body.getBytes(StandardCharsets.UTF_8), method);
    }

    private void handleRuntimeScript(HttpExchange exchange, String method, String rawQuery) throws IOException {
        BenchmarkConfig queryConfig;
        try {
            queryConfig = BenchmarkConfig.parseQuery(rawQuery);
        } catch (IllegalArgumentException ex) {
            sendBadRequest(exchange, method, ex.getMessage());
            return;
        }
        if (queryConfig != null) {
            if (serverConfig.isActive()) {
                sendConflict(exchange, method, "Server benchmark profile is locked");
                return;
            }
            if (!queryConfig.isActive()) {
                sendNotFound(exchange, method);
                return;
            }
            byte[] script = BenchmarkRuntimeScript.generate(queryConfig);
            sendBytes(exchange, 200, "application/javascript; charset=utf-8", script, method);
            return;
        }
        if (runtimeJsBytes == null) {
            sendNotFound(exchange, method);
        } else {
            sendBytes(exchange, 200, "application/javascript; charset=utf-8", runtimeJsBytes, method);
        }
    }

    private void handleProbe(HttpExchange exchange, String method, String rawQuery) throws IOException {
        BenchmarkConfig queryConfig;
        try {
            queryConfig = BenchmarkConfig.parseQuery(rawQuery);
        } catch (IllegalArgumentException ex) {
            sendBadRequest(exchange, method, ex.getMessage());
            return;
        }
        if (queryConfig != null && serverConfig.isActive()) {
            sendConflict(exchange, method, "Server benchmark profile is locked");
            return;
        }
        BenchmarkConfig effective = queryConfig != null ? queryConfig : serverConfig;
        if (!effective.isActive()) {
            sendNotFound(exchange, method);
            return;
        }

        long seq;
        String rawSeq;
        try {
            rawSeq = extractQueryParam(rawQuery, "seq");
        } catch (IllegalArgumentException ex) {
            sendBadRequest(exchange, method, ex.getMessage());
            return;
        }
        if (rawSeq != null) {
            seq = parseStrictNonNegativeLong(rawSeq);
            if (seq < 0) {
                sendBadRequest(exchange, method, "Invalid seq parameter (expected non-negative integer)");
                return;
            }
        } else if (queryConfig != null) {
            seq = 0L;
        } else if ("HEAD".equalsIgnoreCase(method)) {
            seq = probeSequence.get();
        } else {
            seq = probeSequence.getAndIncrement();
        }

        BenchmarkConfig.ProbeOutcome outcome = effective.evaluateProbe(seq);
        if (outcome.delayMs() > 0 && !"HEAD".equalsIgnoreCase(method)) {
            try {
                Thread.sleep(outcome.delayMs());
            } catch (InterruptedException ex) {
                Thread.currentThread().interrupt();
            }
        }

        int status = outcome.transientFault() ? 503 : 200;
        String body = "{\"ok\":" + !outcome.transientFault()
                + ",\"transient\":" + outcome.transientFault()
                + ",\"seq\":" + outcome.seq()
                + ",\"delayMs\":" + outcome.delayMs()
                + "}";
        sendBytes(exchange, status, "application/json; charset=utf-8",
                body.getBytes(StandardCharsets.UTF_8), method);
    }

    private void handleSeedState(HttpExchange exchange, String method, String rawQuery) throws IOException {
        String preset;
        try {
            preset = extractQueryParam(rawQuery, "preset");
        } catch (IllegalArgumentException ex) {
            sendBadRequest(exchange, method, ex.getMessage());
            return;
        }
        if (preset == null || preset.isBlank()) {
            preset = "empty";
        } else {
            preset = preset.trim().toLowerCase(Locale.ROOT);
        }

        String json = switch (preset) {
            case "empty" ->
                    "{\"preset\":\"empty\",\"storage\":{\"automatest_user\":null,\"automatest_cart\":[],\"automatest_orders\":[]}}";
            case "student-cart" ->
                    "{\"preset\":\"student-cart\",\"storage\":{"
                            + "\"automatest_user\":{\"email\":\"student@automatest.org\",\"name\":\"Automatest Student\"},"
                            + "\"automatest_cart\":["
                            + "{\"slug\":\"mechanical-keyboard\",\"title\":\"Automatest Tactile Mechanical Keyboard\",\"price\":149,\"qty\":1},"
                            + "{\"slug\":\"wireless-mouse\",\"title\":\"Precision Ergonomic Wireless Mouse\",\"price\":89,\"qty\":1}"
                            + "],"
                            + "\"automatest_orders\":[]}}";
            case "student-orders" ->
                    "{\"preset\":\"student-orders\",\"storage\":{"
                            + "\"automatest_user\":{\"email\":\"student@automatest.org\",\"name\":\"Automatest Student\"},"
                            + "\"automatest_cart\":[],"
                            + "\"automatest_orders\":[{"
                            + "\"orderId\":\"ORD-DEMO0001\",\"status\":\"Confirmed\",\"total\":\"$238.00\","
                            + "\"customerName\":\"Automatest Student\",\"address\":\"Sheikh Zayed Tech Park, Building 4\","
                            + "\"city\":\"Giza\",\"country\":\"Egypt\","
                            + "\"items\":[{\"slug\":\"mechanical-keyboard\",\"title\":\"Automatest Tactile Mechanical Keyboard\",\"price\":149,\"qty\":1},"
                            + "{\"slug\":\"wireless-mouse\",\"title\":\"Precision Ergonomic Wireless Mouse\",\"price\":89,\"qty\":1}],"
                            + "\"createdAt\":\"2026-01-01T00:00:00.000Z\"}]}}";
            case "engineer-empty" ->
                    "{\"preset\":\"engineer-empty\",\"storage\":{"
                            + "\"automatest_user\":{\"email\":\"engineer@automatest.org\",\"name\":\"QA Engineer\"},"
                            + "\"automatest_cart\":[],\"automatest_orders\":[]}}";
            default -> null;
        };

        if (json == null) {
            sendBadRequest(exchange, method,
                    "Unknown state preset (expected empty|student-cart|student-orders|engineer-empty)");
            return;
        }

        sendBytes(exchange, 200, "application/json; charset=utf-8",
                json.getBytes(StandardCharsets.UTF_8), method);
    }

    static String extractQueryParam(String rawQuery, String targetKey) {
        if (rawQuery == null || rawQuery.isBlank()) {
            return null;
        }
        String found = null;
        for (String pair : rawQuery.split("&")) {
            if (pair.isEmpty()) {
                continue;
            }
            int eq = pair.indexOf('=');
            String rawKey = eq >= 0 ? pair.substring(0, eq) : pair;
            String key;
            try {
                key = URLDecoder.decode(rawKey, StandardCharsets.UTF_8);
            } catch (IllegalArgumentException ex) {
                continue;
            }
            if (targetKey.equals(key)) {
                if (found != null) {
                    throw new IllegalArgumentException("Duplicate query parameter: " + targetKey);
                }
                if (eq < 0) {
                    throw new IllegalArgumentException("Missing value for query parameter: " + targetKey);
                }
                try {
                    found = URLDecoder.decode(pair.substring(eq + 1), StandardCharsets.UTF_8);
                } catch (IllegalArgumentException ex) {
                    throw new IllegalArgumentException("Malformed percent-encoding for query parameter: " + targetKey, ex);
                }
            }
        }
        return found;
    }

    private static long parseStrictNonNegativeLong(String raw) {
        if (raw == null || raw.isEmpty()) {
            return -1L;
        }
        for (int i = 0; i < raw.length(); i++) {
            char c = raw.charAt(i);
            if (c < '0' || c > '9') {
                return -1L;
            }
        }
        try {
            return Long.parseLong(raw);
        } catch (NumberFormatException ex) {
            return -1L;
        }
    }

    private static byte[] injectRuntimeScript(byte[] rawIndexHtml, String scriptSrc) {
        String html = new String(rawIndexHtml, StandardCharsets.UTF_8);
        int bodyCloseIdx = html.toLowerCase(Locale.ROOT).lastIndexOf("</body>");
        if (bodyCloseIdx < 0) {
            throw new IllegalStateException("Missing </body> marker in /static/index.html");
        }
        String tag = RUNTIME_SCRIPT_PATH.equals(scriptSrc)
                ? RUNTIME_SCRIPT_TAG
                : "  <script src=\"" + scriptSrc.replace("&", "&amp;") + "\"></script>\n";
        String injected = html.substring(0, bodyCloseIdx)
                + tag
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

    private void sendMethodNotAllowed(HttpExchange exchange, String method) throws IOException {
        sendBytes(exchange, 405, "text/plain; charset=utf-8",
                "Method Not Allowed".getBytes(StandardCharsets.UTF_8), method);
    }

    private void sendBadRequest(HttpExchange exchange, String method, String message) throws IOException {
        String safe = BenchmarkConfig.jsonString(message == null ? "Bad Request" : message);
        sendBytes(exchange, 400, "application/json; charset=utf-8",
                ("{\"error\":" + safe + "}").getBytes(StandardCharsets.UTF_8), method);
    }

    private void sendConflict(HttpExchange exchange, String method, String message) throws IOException {
        String safe = BenchmarkConfig.jsonString(message == null ? "Conflict" : message);
        sendBytes(exchange, 409, "application/json; charset=utf-8",
                ("{\"error\":" + safe + "}").getBytes(StandardCharsets.UTF_8), method);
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
        exchange.getResponseHeaders().set("Content-Security-Policy", CONTENT_SECURITY_POLICY);
        exchange.getResponseHeaders().set("X-Content-Type-Options", X_CONTENT_TYPE_OPTIONS);
        exchange.getResponseHeaders().set("Referrer-Policy", REFERRER_POLICY);
        exchange.getResponseHeaders().set("X-Frame-Options", X_FRAME_OPTIONS);
        exchange.getResponseHeaders().set("Permissions-Policy", PERMISSIONS_POLICY);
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
