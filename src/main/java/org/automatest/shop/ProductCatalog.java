package org.automatest.shop;

import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Canonical, zero-dependency read-only product catalog mirroring the frozen v1.0.0 app.js catalog.
 */
public final class ProductCatalog {

    public record Product(
            String slug,
            String title,
            double price,
            String category,
            String sku,
            String description
    ) {
        public String formattedPrice() {
            return String.format(Locale.ROOT, "$%.2f", price);
        }
    }

    public static final Set<String> VALID_CATEGORIES = Set.of("all", "peripherals", "displays", "ergonomics");

    private static final List<Product> ITEMS = List.of(
            new Product(
                    "mechanical-keyboard",
                    "Automatest Tactile Mechanical Keyboard",
                    149.00,
                    "peripherals",
                    "AT-KB-01",
                    "Hot-swappable gasket-mount mechanical keyboard tuned for all-day test authoring."
            ),
            new Product(
                    "wireless-mouse",
                    "Precision Ergonomic Wireless Mouse",
                    89.00,
                    "peripherals",
                    "AT-MS-02",
                    "Low-latency optical sensor with contoured thumb rest and dual-host switching."
            ),
            new Product(
                    "4k-monitor",
                    "27-Inch 4K IPS Coding Monitor",
                    399.00,
                    "displays",
                    "AT-MN-03",
                    "Crisp 163 PPI matte IPS panel with USB-C power delivery for side-by-side IDE and browser inspection."
            ),
            new Product(
                    "usb-c-dock",
                    "Thunderbolt 4 Dual-4K Docking Station",
                    219.00,
                    "peripherals",
                    "AT-DK-04",
                    "Single-cable workstation hub with 96W host charging, 2.5GbE, and dual 4K60 outputs."
            ),
            new Product(
                    "studio-mic",
                    "Cardioid USB Condenser Microphone",
                    129.00,
                    "peripherals",
                    "AT-MC-05",
                    "Broadcast-clarity desktop microphone with hardware mute and zero-latency headphone tap."
            ),
            new Product(
                    "key-light",
                    "Bi-Color LED Desk Key Light",
                    119.00,
                    "displays",
                    "AT-KL-06",
                    "Edge-lit diffused studio panel adjustable from 2900K to 7000K for crisp presenter lighting."
            ),
            new Product(
                    "laptop-stand",
                    "Aluminum Ventilated Laptop Riser",
                    59.00,
                    "ergonomics",
                    "AT-LS-07",
                    "CNC-machined anodized stand elevating notebooks to eye-level ergonomic posture."
            ),
            new Product(
                    "webcam-4k",
                    "Ultra-HD 60fps Presenter Webcam",
                    179.00,
                    "displays",
                    "AT-WC-08",
                    "Sony STARVIS sensor webcam with fast phase-detect autofocus and privacy shutter."
            ),
            new Product(
                    "noise-headphones",
                    "Studio Closed-Back Monitoring Headphones",
                    199.00,
                    "peripherals",
                    "AT-HP-09",
                    "Neutral reference drivers with memory-foam acoustic isolation earcups."
            ),
            new Product(
                    "desk-mat",
                    "Anti-Static Wool Felt Desk Mat",
                    39.00,
                    "ergonomics",
                    "AT-DM-10",
                    "900x400mm merino-blend desk surface protecting wrist contact zones."
            ),
            new Product(
                    "monitor-arm",
                    "Gas-Spring Single Monitor Arm",
                    109.00,
                    "ergonomics",
                    "AT-MA-11",
                    "Full-motion counterbalance arm with integrated cable channels for up to 34-inch displays."
            ),
            new Product(
                    "ergonomic-footrest",
                    "Adjustable Under-Desk Ergonomic Footrest",
                    69.00,
                    "ergonomics",
                    "AT-FR-12",
                    "Tilt-rocking textured platform engineered to reduce lower-back pressure during long sessions."
            )
    );

    private ProductCatalog() {
    }

    public static List<Product> all() {
        return ITEMS;
    }

    public static List<Product> filterByCategory(String rawCategory) {
        if (rawCategory == null) {
            return ITEMS;
        }
        String normalized = rawCategory.trim().toLowerCase(Locale.ROOT);
        if (normalized.isEmpty() || !VALID_CATEGORIES.contains(normalized)) {
            String preview = rawCategory.length() > 64 ? rawCategory.substring(0, 64) + "..." : rawCategory;
            throw new IllegalArgumentException(
                    "Invalid category parameter: " + preview + " (expected all|peripherals|displays|ergonomics)"
            );
        }
        if ("all".equals(normalized)) {
            return ITEMS;
        }
        return ITEMS.stream()
                .filter(p -> p.category().equals(normalized))
                .toList();
    }

    public static String toJson(List<Product> products) {
        StringBuilder sb = new StringBuilder(2048);
        sb.append("{\"count\":").append(products.size())
                .append(",\"currency\":\"USD\",\"products\":[");
        for (int i = 0; i < products.size(); i++) {
            if (i > 0) {
                sb.append(',');
            }
            Product p = products.get(i);
            sb.append("{\"slug\":").append(BenchmarkConfig.jsonString(p.slug()))
                    .append(",\"title\":").append(BenchmarkConfig.jsonString(p.title()))
                    .append(",\"price\":").append(String.format(Locale.ROOT, "%.2f", p.price()))
                    .append(",\"formattedPrice\":").append(BenchmarkConfig.jsonString(p.formattedPrice()))
                    .append(",\"category\":").append(BenchmarkConfig.jsonString(p.category()))
                    .append(",\"sku\":").append(BenchmarkConfig.jsonString(p.sku()))
                    .append(",\"description\":").append(BenchmarkConfig.jsonString(p.description()))
                    .append('}');
        }
        sb.append("]}");
        return sb.toString();
    }
}
