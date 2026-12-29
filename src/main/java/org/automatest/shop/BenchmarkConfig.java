package org.automatest.shop;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;

/**
 * Immutable, opt-in benchmark configuration parsed from CLI args, JVM properties, environment variables,
 * or opt-in query parameters. Disabled by default so zero-flag student runs preserve exact v1.0.0 behavior.
 */
public record BenchmarkConfig(
        MutationProfile mutationProfile,
        NegativeOracle negativeOracle,
        Preset preset,
        int domLatencyMs,
        int faultRatePercent,
        Long seed,
        boolean printManifest
) {
    public static final String SCHEMA = "automatest-shop-demo.benchmark/v1";
    public static final String APP_NAME = "automatest-shop-demo";
    public static final String APP_VERSION = "1.1.0";
    public static final String HEALTH_VERSION = "1.0.0";
    public static final String FIXED_EPOCH_ISO = "2026-01-01T00:00:00.000Z";
    public static final long DEFAULT_SEED = 42L;
    public static final int MAX_DOM_LATENCY_MS = 5000;
    public static final int MAX_FAULT_RATE_PERCENT = 100;

    public static final String FLAG_MUTATION_PROFILE = "--benchmark-mutation-profile";
    public static final String FLAG_NEGATIVE_ORACLE = "--benchmark-negative-oracle";
    public static final String FLAG_PRESET = "--benchmark-preset";
    public static final String FLAG_DOM_LATENCY_MS = "--benchmark-dom-latency-ms";
    public static final String FLAG_FAULT_RATE = "--benchmark-fault-rate";
    public static final String FLAG_SEED = "--benchmark-seed";
    public static final String FLAG_PRINT_MANIFEST = "--benchmark-print-manifest";

    public static final String PROP_MUTATION_PROFILE = "benchmark.mutation.profile";
    public static final String PROP_NEGATIVE_ORACLE = "benchmark.negative.oracle";
    public static final String PROP_PRESET = "benchmark.preset";
    public static final String PROP_DOM_LATENCY_MS = "benchmark.dom.latency.ms";
    public static final String PROP_FAULT_RATE = "benchmark.fault.rate";
    public static final String PROP_SEED = "benchmark.seed";

    public static final String ENV_MUTATION_PROFILE = "BENCHMARK_MUTATION_PROFILE";
    public static final String ENV_NEGATIVE_ORACLE = "BENCHMARK_NEGATIVE_ORACLE";
    public static final String ENV_PRESET = "BENCHMARK_PRESET";
    public static final String ENV_DOM_LATENCY_MS = "BENCHMARK_DOM_LATENCY_MS";
    public static final String ENV_FAULT_RATE = "BENCHMARK_FAULT_RATE";
    public static final String ENV_SEED = "BENCHMARK_SEED";

    public static final String QUERY_PROFILE = "bench_profile";
    public static final String QUERY_ORACLE = "bench_oracle";
    public static final String QUERY_PRESET = "bench_preset";
    public static final String QUERY_LATENCY_MS = "bench_latency_ms";
    public static final String QUERY_FAULT_RATE = "bench_fault_rate";
    public static final String QUERY_SEED = "bench_seed";

    public enum MutationProfile {
        NONE("none", "none"),
        D1("D1", "d1-id-rename"),
        D2("D2", "d2-testid-drift"),
        D3("D3", "d3-class-layout-wrap"),
        D4("D4", "d4-copy-label-shift"),
        D5("D5", "d5-combined-delayed-hydration");

        private final String code;
        private final String slug;

        MutationProfile(String code, String slug) {
            this.code = code;
            this.slug = slug;
        }

        public String code() {
            return code;
        }

        public String slug() {
            return slug;
        }

        public static MutationProfile parse(String raw) {
            String normalized = requireNonBlank(raw, FLAG_MUTATION_PROFILE).toUpperCase(Locale.ROOT);
            return switch (normalized) {
                case "NONE" -> NONE;
                case "D1" -> D1;
                case "D2" -> D2;
                case "D3" -> D3;
                case "D4" -> D4;
                case "D5" -> D5;
                default -> throw new IllegalArgumentException(
                        "Invalid mutation profile: " + raw + " (expected none|D1|D2|D3|D4|D5)");
            };
        }
    }

    public enum NegativeOracle {
        NONE("none", "none"),
        D6("D6", "d6-checkout-total-bug");

        private final String code;
        private final String slug;

        NegativeOracle(String code, String slug) {
            this.code = code;
            this.slug = slug;
        }

        public String code() {
            return code;
        }

        public String slug() {
            return slug;
        }

        public static NegativeOracle parse(String raw) {
            String normalized = requireNonBlank(raw, FLAG_NEGATIVE_ORACLE).toUpperCase(Locale.ROOT);
            return switch (normalized) {
                case "NONE" -> NONE;
                case "D6" -> D6;
                default -> throw new IllegalArgumentException(
                        "Invalid negative oracle: " + raw + " (expected none|D6)");
            };
        }
    }

    public enum Preset {
        NONE("none", MutationProfile.NONE, 0, 0),
        SLOW_DOM("slow-dom", MutationProfile.NONE, 250, 0),
        FLAKY_API("flaky-api", MutationProfile.NONE, 0, 35),
        LOCATOR_SHIFT("locator-shift", MutationProfile.D5, 0, 0),
        FULL_CHAOS("full-chaos", MutationProfile.D5, 200, 30);

        private final String slug;
        private final MutationProfile defaultProfile;
        private final int defaultDomLatencyMs;
        private final int defaultFaultRatePercent;

        Preset(String slug, MutationProfile defaultProfile, int defaultDomLatencyMs, int defaultFaultRatePercent) {
            this.slug = slug;
            this.defaultProfile = defaultProfile;
            this.defaultDomLatencyMs = defaultDomLatencyMs;
            this.defaultFaultRatePercent = defaultFaultRatePercent;
        }

        public String slug() {
            return slug;
        }

        public MutationProfile defaultProfile() {
            return defaultProfile;
        }

        public int defaultDomLatencyMs() {
            return defaultDomLatencyMs;
        }

        public int defaultFaultRatePercent() {
            return defaultFaultRatePercent;
        }

        public static Preset parse(String raw) {
            String normalized = requireNonBlank(raw, FLAG_PRESET).toLowerCase(Locale.ROOT);
            return switch (normalized) {
                case "none", "instant", "default" -> NONE;
                case "slow-dom" -> SLOW_DOM;
                case "flaky-api" -> FLAKY_API;
                case "locator-shift" -> LOCATOR_SHIFT;
                case "full-chaos" -> FULL_CHAOS;
                default -> throw new IllegalArgumentException(
                        "Invalid benchmark preset: " + raw
                                + " (expected none|instant|slow-dom|flaky-api|locator-shift|full-chaos)");
            };
        }
    }

    public record ProbeOutcome(long seq, boolean transientFault, int delayMs, int roll) {
    }

    public BenchmarkConfig {
        if (mutationProfile == null) {
            throw new IllegalArgumentException("mutationProfile must not be null");
        }
        if (negativeOracle == null) {
            throw new IllegalArgumentException("negativeOracle must not be null");
        }
        if (preset == null) {
            throw new IllegalArgumentException("preset must not be null");
        }
        if (domLatencyMs < 0 || domLatencyMs > MAX_DOM_LATENCY_MS) {
            throw new IllegalArgumentException(
                    "domLatencyMs out of range 0.." + MAX_DOM_LATENCY_MS + ": " + domLatencyMs);
        }
        if (faultRatePercent < 0 || faultRatePercent > MAX_FAULT_RATE_PERCENT) {
            throw new IllegalArgumentException(
                    "faultRatePercent out of range 0.." + MAX_FAULT_RATE_PERCENT + ": " + faultRatePercent);
        }
        boolean active = mutationProfile != MutationProfile.NONE
                || negativeOracle != NegativeOracle.NONE
                || domLatencyMs > 0
                || faultRatePercent > 0;
        if (!active && seed != null) {
            throw new IllegalArgumentException(
                    FLAG_SEED + " requires an active mutation, oracle, latency, or fault-injection profile");
        }
    }

    public BenchmarkConfig(
            MutationProfile mutationProfile,
            NegativeOracle negativeOracle,
            Long seed,
            boolean printManifest
    ) {
        this(mutationProfile, negativeOracle, Preset.NONE, 0, 0, seed, printManifest);
    }

    public static BenchmarkConfig disabled() {
        return new BenchmarkConfig(MutationProfile.NONE, NegativeOracle.NONE, Preset.NONE, 0, 0, null, false);
    }

    public boolean isActive() {
        return mutationProfile != MutationProfile.NONE
                || negativeOracle != NegativeOracle.NONE
                || domLatencyMs > 0
                || faultRatePercent > 0;
    }

    public long effectiveSeed() {
        if (!isActive()) {
            throw new IllegalStateException("No active benchmark profile");
        }
        return seed != null ? seed : DEFAULT_SEED;
    }

    public int effectiveDomDelayMs() {
        if (domLatencyMs > 0) {
            return domLatencyMs;
        }
        if (mutationProfile == MutationProfile.D5) {
            return BenchmarkRuntimeScript.deriveHydrationDelayMs(effectiveSeed());
        }
        return 0;
    }

    public ProbeOutcome evaluateProbe(long seq) {
        if (!isActive()) {
            throw new IllegalStateException("No active benchmark profile");
        }
        if (seq < 0) {
            throw new IllegalArgumentException("Probe sequence must be non-negative: " + seq);
        }
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            String payload = "automatest-shop-demo:probe:" + Long.toUnsignedString(effectiveSeed()) + ":" + seq;
            byte[] digest = md.digest(payload.getBytes(StandardCharsets.UTF_8));
            int roll = Byte.toUnsignedInt(digest[0]) % 100;
            boolean fault = faultRatePercent > 0 && roll < faultRatePercent;
            int baseDelay = effectiveDomDelayMs();
            int jitter = baseDelay > 0 ? (Byte.toUnsignedInt(digest[1]) % 25) : 0;
            int delay = baseDelay > 0 ? Math.min(MAX_DOM_LATENCY_MS, baseDelay + jitter) : 0;
            return new ProbeOutcome(seq, fault, delay, roll);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    public String toCanonicalQuery() {
        if (!isActive()) {
            return "";
        }
        StringBuilder sb = new StringBuilder();
        if (preset != Preset.NONE) {
            appendQueryParam(sb, QUERY_PRESET, preset.slug());
        }
        if (mutationProfile != preset.defaultProfile()) {
            appendQueryParam(sb, QUERY_PROFILE, mutationProfile.code());
        }
        if (negativeOracle != NegativeOracle.NONE) {
            appendQueryParam(sb, QUERY_ORACLE, negativeOracle.code());
        }
        if (domLatencyMs != preset.defaultDomLatencyMs()) {
            appendQueryParam(sb, QUERY_LATENCY_MS, Integer.toString(domLatencyMs));
        }
        if (faultRatePercent != preset.defaultFaultRatePercent()) {
            appendQueryParam(sb, QUERY_FAULT_RATE, Integer.toString(faultRatePercent));
        }
        appendQueryParam(sb, QUERY_SEED, Long.toUnsignedString(effectiveSeed()));
        return sb.toString();
    }

    private static void appendQueryParam(StringBuilder sb, String key, String value) {
        if (!sb.isEmpty()) {
            sb.append('&');
        }
        sb.append(key).append('=').append(value);
    }

    /**
     * Parses configuration with precedence: CLI args &gt; JVM system properties &gt; environment variables.
     * Fails closed with {@link IllegalArgumentException} on unknown flags, missing values, invalid values,
     * or an explicit seed without an active profile.
     */
    public static BenchmarkConfig parse(String[] args, Map<String, String> env, Properties sysProps) {
        String cliMutation = null;
        String cliOracle = null;
        String cliPreset = null;
        String cliLatency = null;
        String cliFaultRate = null;
        String cliSeed = null;
        String cliPropMutation = null;
        String cliPropOracle = null;
        String cliPropPreset = null;
        String cliPropLatency = null;
        String cliPropFaultRate = null;
        String cliPropSeed = null;
        boolean printManifest = false;

        if (args != null) {
            for (int i = 0; i < args.length; i++) {
                String arg = args[i];
                if (arg == null) {
                    continue;
                }
                if (FLAG_PRINT_MANIFEST.equals(arg)) {
                    printManifest = true;
                } else if (arg.startsWith(FLAG_PRINT_MANIFEST + "=")) {
                    throw new IllegalArgumentException(FLAG_PRINT_MANIFEST + " does not accept a value");
                } else if (FLAG_MUTATION_PROFILE.equals(arg)) {
                    cliMutation = readNextValue(args, ++i, FLAG_MUTATION_PROFILE);
                } else if (arg.startsWith(FLAG_MUTATION_PROFILE + "=")) {
                    cliMutation = requireNonBlank(arg.substring(FLAG_MUTATION_PROFILE.length() + 1), FLAG_MUTATION_PROFILE);
                } else if (arg.startsWith("-D" + PROP_MUTATION_PROFILE + "=")) {
                    cliPropMutation = requireNonBlank(arg.substring(PROP_MUTATION_PROFILE.length() + 3), FLAG_MUTATION_PROFILE);
                } else if (FLAG_NEGATIVE_ORACLE.equals(arg)) {
                    cliOracle = readNextValue(args, ++i, FLAG_NEGATIVE_ORACLE);
                } else if (arg.startsWith(FLAG_NEGATIVE_ORACLE + "=")) {
                    cliOracle = requireNonBlank(arg.substring(FLAG_NEGATIVE_ORACLE.length() + 1), FLAG_NEGATIVE_ORACLE);
                } else if (arg.startsWith("-D" + PROP_NEGATIVE_ORACLE + "=")) {
                    cliPropOracle = requireNonBlank(arg.substring(PROP_NEGATIVE_ORACLE.length() + 3), FLAG_NEGATIVE_ORACLE);
                } else if (FLAG_PRESET.equals(arg)) {
                    cliPreset = readNextValue(args, ++i, FLAG_PRESET);
                } else if (arg.startsWith(FLAG_PRESET + "=")) {
                    cliPreset = requireNonBlank(arg.substring(FLAG_PRESET.length() + 1), FLAG_PRESET);
                } else if (arg.startsWith("-D" + PROP_PRESET + "=")) {
                    cliPropPreset = requireNonBlank(arg.substring(PROP_PRESET.length() + 3), FLAG_PRESET);
                } else if (FLAG_DOM_LATENCY_MS.equals(arg)) {
                    cliLatency = readNextValue(args, ++i, FLAG_DOM_LATENCY_MS);
                } else if (arg.startsWith(FLAG_DOM_LATENCY_MS + "=")) {
                    cliLatency = requireNonBlank(arg.substring(FLAG_DOM_LATENCY_MS.length() + 1), FLAG_DOM_LATENCY_MS);
                } else if (arg.startsWith("-D" + PROP_DOM_LATENCY_MS + "=")) {
                    cliPropLatency = requireNonBlank(arg.substring(PROP_DOM_LATENCY_MS.length() + 3), FLAG_DOM_LATENCY_MS);
                } else if (FLAG_FAULT_RATE.equals(arg)) {
                    cliFaultRate = readNextValue(args, ++i, FLAG_FAULT_RATE);
                } else if (arg.startsWith(FLAG_FAULT_RATE + "=")) {
                    cliFaultRate = requireNonBlank(arg.substring(FLAG_FAULT_RATE.length() + 1), FLAG_FAULT_RATE);
                } else if (arg.startsWith("-D" + PROP_FAULT_RATE + "=")) {
                    cliPropFaultRate = requireNonBlank(arg.substring(PROP_FAULT_RATE.length() + 3), FLAG_FAULT_RATE);
                } else if (FLAG_SEED.equals(arg)) {
                    cliSeed = readNextValue(args, ++i, FLAG_SEED);
                } else if (arg.startsWith(FLAG_SEED + "=")) {
                    cliSeed = requireNonBlank(arg.substring(FLAG_SEED.length() + 1), FLAG_SEED);
                } else if (arg.startsWith("-D" + PROP_SEED + "=")) {
                    cliPropSeed = requireNonBlank(arg.substring(PROP_SEED.length() + 3), FLAG_SEED);
                } else if (arg.startsWith("--benchmark-") || arg.startsWith("-Dbenchmark.")) {
                    throw new IllegalArgumentException("Unknown benchmark option: " + arg);
                }
            }
        }

        String rawPreset = firstProvided(cliPreset, cliPropPreset, readProp(sysProps, PROP_PRESET), readEnv(env, ENV_PRESET));
        String rawMutation = firstProvided(cliMutation, cliPropMutation, readProp(sysProps, PROP_MUTATION_PROFILE), readEnv(env, ENV_MUTATION_PROFILE));
        String rawOracle = firstProvided(cliOracle, cliPropOracle, readProp(sysProps, PROP_NEGATIVE_ORACLE), readEnv(env, ENV_NEGATIVE_ORACLE));
        String rawLatency = firstProvided(cliLatency, cliPropLatency, readProp(sysProps, PROP_DOM_LATENCY_MS), readEnv(env, ENV_DOM_LATENCY_MS));
        String rawFaultRate = firstProvided(cliFaultRate, cliPropFaultRate, readProp(sysProps, PROP_FAULT_RATE), readEnv(env, ENV_FAULT_RATE));
        String rawSeed = firstProvided(cliSeed, cliPropSeed, readProp(sysProps, PROP_SEED), readEnv(env, ENV_SEED));

        return assembleConfig(rawPreset, rawMutation, rawOracle, rawLatency, rawFaultRate, rawSeed, printManifest);
    }

    /**
     * Parses opt-in benchmark controls from an HTTP query string.
     * Returns {@code null} if no {@code bench_*} query parameter is present.
     * Fails closed with {@link IllegalArgumentException} on unknown {@code bench_*} keys, duplicates, or invalid values.
     */
    public static BenchmarkConfig parseQuery(String rawQuery) {
        if (rawQuery == null || rawQuery.isBlank()) {
            return null;
        }
        Map<String, String> params = new HashMap<>();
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
                if (rawKey.startsWith("bench_")) {
                    throw new IllegalArgumentException("Malformed percent-encoding in query parameter key", ex);
                }
                continue;
            }
            if (!key.startsWith("bench_")) {
                continue;
            }
            if (!isAllowedQueryKey(key)) {
                throw new IllegalArgumentException("Unknown benchmark query parameter: " + key);
            }
            if (eq < 0) {
                throw new IllegalArgumentException("Missing value for query parameter: " + key);
            }
            String value;
            try {
                value = URLDecoder.decode(pair.substring(eq + 1), StandardCharsets.UTF_8);
            } catch (IllegalArgumentException ex) {
                throw new IllegalArgumentException("Malformed percent-encoding for query parameter: " + key, ex);
            }
            if (params.put(key, requireNonBlank(value, key)) != null) {
                throw new IllegalArgumentException("Duplicate benchmark query parameter: " + key);
            }
        }
        if (params.isEmpty()) {
            return null;
        }
        return assembleConfig(
                params.get(QUERY_PRESET),
                params.get(QUERY_PROFILE),
                params.get(QUERY_ORACLE),
                params.get(QUERY_LATENCY_MS),
                params.get(QUERY_FAULT_RATE),
                params.get(QUERY_SEED),
                false
        );
    }

    private static boolean isAllowedQueryKey(String key) {
        return QUERY_PROFILE.equals(key)
                || QUERY_ORACLE.equals(key)
                || QUERY_PRESET.equals(key)
                || QUERY_LATENCY_MS.equals(key)
                || QUERY_FAULT_RATE.equals(key)
                || QUERY_SEED.equals(key);
    }

    private static BenchmarkConfig assembleConfig(
            String rawPreset,
            String rawMutation,
            String rawOracle,
            String rawLatency,
            String rawFaultRate,
            String rawSeed,
            boolean printManifest
    ) {
        Preset preset = rawPreset != null ? Preset.parse(rawPreset) : Preset.NONE;
        MutationProfile mutation = rawMutation != null
                ? MutationProfile.parse(rawMutation)
                : preset.defaultProfile();
        NegativeOracle oracle = rawOracle != null
                ? NegativeOracle.parse(rawOracle)
                : NegativeOracle.NONE;
        int latencyMs = rawLatency != null
                ? parseBoundedInt(rawLatency, FLAG_DOM_LATENCY_MS, 0, MAX_DOM_LATENCY_MS)
                : preset.defaultDomLatencyMs();
        int faultRate = rawFaultRate != null
                ? parseBoundedInt(rawFaultRate, FLAG_FAULT_RATE, 0, MAX_FAULT_RATE_PERCENT)
                : preset.defaultFaultRatePercent();

        boolean active = mutation != MutationProfile.NONE
                || oracle != NegativeOracle.NONE
                || latencyMs > 0
                || faultRate > 0;

        if (!active && rawSeed != null) {
            throw new IllegalArgumentException(
                    FLAG_SEED + " requires an active mutation, oracle, latency, or fault-injection profile");
        }

        Long parsedSeed = null;
        if (rawSeed != null) {
            parsedSeed = parseUnsignedSeed(rawSeed);
        } else if (active) {
            parsedSeed = DEFAULT_SEED;
        }

        return new BenchmarkConfig(mutation, oracle, preset, latencyMs, faultRate, parsedSeed, printManifest);
    }

    public static int parseBoundedInt(String raw, String optionName, int min, int max) {
        String trimmed = requireNonBlank(raw, optionName);
        for (int i = 0; i < trimmed.length(); i++) {
            char c = trimmed.charAt(i);
            if (c < '0' || c > '9') {
                throw new IllegalArgumentException("Invalid integer for " + optionName + ": " + raw);
            }
        }
        try {
            int val = Integer.parseInt(trimmed);
            if (val < min || val > max) {
                throw new IllegalArgumentException(
                        optionName + " out of range " + min + ".." + max + ": " + raw);
            }
            return val;
        } catch (NumberFormatException ex) {
            throw new IllegalArgumentException("Invalid integer for " + optionName + ": " + raw, ex);
        }
    }

    public static long parseUnsignedSeed(String raw) {
        String trimmed = requireNonBlank(raw, FLAG_SEED);
        for (int i = 0; i < trimmed.length(); i++) {
            char c = trimmed.charAt(i);
            if (c < '0' || c > '9') {
                throw new IllegalArgumentException("Invalid unsigned 64-bit seed: " + raw);
            }
        }
        try {
            return Long.parseUnsignedLong(trimmed);
        } catch (NumberFormatException ex) {
            throw new IllegalArgumentException("Seed out of unsigned 64-bit range: " + raw, ex);
        }
    }

    public String buildManifestJson(
            byte[] indexHtmlBytes,
            byte[] appJsBytes,
            byte[] stylesCssBytes,
            byte[] runtimeJsBytes
    ) {
        int delayMs = effectiveDomDelayMs();
        String seedJson = isActive() ? jsonString(Long.toUnsignedString(effectiveSeed())) : "null";
        String epochJson = isActive() ? jsonString(FIXED_EPOCH_ISO) : "null";
        String runtimeHashJson = (isActive() && runtimeJsBytes != null)
                ? jsonString(sha256Hex(runtimeJsBytes))
                : "null";

        return "{\n"
                + "  \"schema\": " + jsonString(SCHEMA) + ",\n"
                + "  \"app\": " + jsonString(APP_NAME) + ",\n"
                + "  \"appVersion\": " + jsonString(APP_VERSION) + ",\n"
                + "  \"healthVersion\": " + jsonString(HEALTH_VERSION) + ",\n"
                + "  \"active\": " + isActive() + ",\n"
                + "  \"preset\": " + jsonString(preset.slug()) + ",\n"
                + "  \"mutationProfile\": " + jsonString(mutationProfile.code()) + ",\n"
                + "  \"mutationProfileName\": " + jsonString(mutationProfile.slug()) + ",\n"
                + "  \"negativeOracle\": " + jsonString(negativeOracle.code()) + ",\n"
                + "  \"negativeOracleName\": " + jsonString(negativeOracle.slug()) + ",\n"
                + "  \"domLatencyMs\": " + domLatencyMs + ",\n"
                + "  \"faultRatePercent\": " + faultRatePercent + ",\n"
                + "  \"seed\": " + seedJson + ",\n"
                + "  \"deterministicOrderId\": " + isActive() + ",\n"
                + "  \"fixedEpochIso\": " + epochJson + ",\n"
                + "  \"hydrationDelayMs\": " + delayMs + ",\n"
                + "  \"assets\": {\n"
                + "    \"index.html\": " + jsonString(sha256Hex(indexHtmlBytes)) + ",\n"
                + "    \"app.js\": " + jsonString(sha256Hex(appJsBytes)) + ",\n"
                + "    \"styles.css\": " + jsonString(sha256Hex(stylesCssBytes)) + "\n"
                + "  },\n"
                + "  \"runtimeScriptSha256\": " + runtimeHashJson + "\n"
                + "}\n";
    }

    public static String sha256Hex(byte[] data) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(data));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    private static String readNextValue(String[] args, int index, String flag) {
        if (index >= args.length || args[index] == null || args[index].startsWith("-")) {
            throw new IllegalArgumentException("Missing value for " + flag);
        }
        return requireNonBlank(args[index], flag);
    }

    private static String firstProvided(String... values) {
        for (String v : values) {
            if (v != null) {
                return v;
            }
        }
        return null;
    }

    private static String readProp(Properties props, String key) {
        return props == null ? null : props.getProperty(key);
    }

    private static String readEnv(Map<String, String> env, String key) {
        return env == null ? null : env.get(key);
    }

    private static String requireNonBlank(String raw, String optionName) {
        if (raw == null || raw.isBlank()) {
            throw new IllegalArgumentException("Missing or blank value for " + optionName);
        }
        return raw.trim();
    }

    static String jsonString(String value) {
        StringBuilder sb = new StringBuilder(value.length() + 2);
        sb.append('"');
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '\\' -> sb.append("\\\\");
                case '"' -> sb.append("\\\"");
                case '\b' -> sb.append("\\b");
                case '\f' -> sb.append("\\f");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (c < 0x20) {
                        sb.append(String.format(Locale.ROOT, "\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
                }
            }
        }
        sb.append('"');
        return sb.toString();
    }

    /**
     * Never reveal active benchmark settings through {@code toString()} in logs.
     */
    @Override
    public String toString() {
        return "BenchmarkConfig[redacted]";
    }

    static byte[] utf8(String text) {
        return text.getBytes(StandardCharsets.UTF_8);
    }
}
