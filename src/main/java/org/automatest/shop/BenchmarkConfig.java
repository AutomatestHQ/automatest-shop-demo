package org.automatest.shop;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Map;
import java.util.Properties;

/**
 * Immutable, opt-in benchmark configuration parsed from CLI args, JVM properties, or environment variables.
 * Disabled by default so zero-flag student runs preserve exact v1.0.0 behavior.
 */
public record BenchmarkConfig(
        MutationProfile mutationProfile,
        NegativeOracle negativeOracle,
        Long seed,
        boolean printManifest
) {
    public static final String SCHEMA = "automatest-shop-demo.benchmark/v1";
    public static final String APP_NAME = "automatest-shop-demo";
    public static final String APP_VERSION = "1.1.0";
    public static final String HEALTH_VERSION = "1.0.0";
    public static final String FIXED_EPOCH_ISO = "2026-01-01T00:00:00.000Z";
    public static final long DEFAULT_SEED = 42L;

    public static final String FLAG_MUTATION_PROFILE = "--benchmark-mutation-profile";
    public static final String FLAG_NEGATIVE_ORACLE = "--benchmark-negative-oracle";
    public static final String FLAG_SEED = "--benchmark-seed";
    public static final String FLAG_PRINT_MANIFEST = "--benchmark-print-manifest";

    public static final String PROP_MUTATION_PROFILE = "benchmark.mutation.profile";
    public static final String PROP_NEGATIVE_ORACLE = "benchmark.negative.oracle";
    public static final String PROP_SEED = "benchmark.seed";

    public static final String ENV_MUTATION_PROFILE = "BENCHMARK_MUTATION_PROFILE";
    public static final String ENV_NEGATIVE_ORACLE = "BENCHMARK_NEGATIVE_ORACLE";
    public static final String ENV_SEED = "BENCHMARK_SEED";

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

    public BenchmarkConfig {
        if (mutationProfile == null) {
            throw new IllegalArgumentException("mutationProfile must not be null");
        }
        if (negativeOracle == null) {
            throw new IllegalArgumentException("negativeOracle must not be null");
        }
        boolean active = mutationProfile != MutationProfile.NONE || negativeOracle != NegativeOracle.NONE;
        if (!active && seed != null) {
            throw new IllegalArgumentException(
                    FLAG_SEED + " requires an active mutation or negative-oracle profile");
        }
    }

    public static BenchmarkConfig disabled() {
        return new BenchmarkConfig(MutationProfile.NONE, NegativeOracle.NONE, null, false);
    }

    public boolean isActive() {
        return mutationProfile != MutationProfile.NONE || negativeOracle != NegativeOracle.NONE;
    }

    public long effectiveSeed() {
        if (!isActive()) {
            throw new IllegalStateException("No active benchmark profile");
        }
        return seed != null ? seed : DEFAULT_SEED;
    }

    /**
     * Parses configuration with precedence: CLI args &gt; JVM system properties &gt; environment variables.
     * Fails closed with {@link IllegalArgumentException} on unknown flags, missing values, invalid values,
     * or an explicit seed without an active profile.
     */
    public static BenchmarkConfig parse(String[] args, Map<String, String> env, Properties sysProps) {
        String cliMutation = null;
        String cliOracle = null;
        String cliSeed = null;
        String cliPropMutation = null;
        String cliPropOracle = null;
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

        String rawMutation = firstProvided(cliMutation, cliPropMutation, readProp(sysProps, PROP_MUTATION_PROFILE), readEnv(env, ENV_MUTATION_PROFILE));
        String rawOracle = firstProvided(cliOracle, cliPropOracle, readProp(sysProps, PROP_NEGATIVE_ORACLE), readEnv(env, ENV_NEGATIVE_ORACLE));
        String rawSeed = firstProvided(cliSeed, cliPropSeed, readProp(sysProps, PROP_SEED), readEnv(env, ENV_SEED));

        MutationProfile mutation = rawMutation != null ? MutationProfile.parse(rawMutation) : MutationProfile.NONE;
        NegativeOracle oracle = rawOracle != null ? NegativeOracle.parse(rawOracle) : NegativeOracle.NONE;
        boolean active = mutation != MutationProfile.NONE || oracle != NegativeOracle.NONE;

        if (!active && rawSeed != null) {
            throw new IllegalArgumentException(
                    FLAG_SEED + " requires an active mutation or negative-oracle profile");
        }

        Long parsedSeed = null;
        if (rawSeed != null) {
            parsedSeed = parseUnsignedSeed(rawSeed);
        } else if (active) {
            parsedSeed = DEFAULT_SEED;
        }

        return new BenchmarkConfig(mutation, oracle, parsedSeed, printManifest);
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
        int delayMs = (mutationProfile == MutationProfile.D5)
                ? BenchmarkRuntimeScript.deriveHydrationDelayMs(effectiveSeed())
                : 0;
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
                + "  \"mutationProfile\": " + jsonString(mutationProfile.code()) + ",\n"
                + "  \"mutationProfileName\": " + jsonString(mutationProfile.slug()) + ",\n"
                + "  \"negativeOracle\": " + jsonString(negativeOracle.code()) + ",\n"
                + "  \"negativeOracleName\": " + jsonString(negativeOracle.slug()) + ",\n"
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

    private static String jsonString(String value) {
        return "\"" + value
                .replace("\\", "\\\\")
                .replace("\"", "\\\"")
                .replace("\n", "\\n")
                .replace("\r", "\\r")
                .replace("\t", "\\t")
                + "\"";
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
