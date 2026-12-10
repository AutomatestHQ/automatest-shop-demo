(function () {
  "use strict";

  const STORAGE_KEYS = {
    USER: "automatest_user",
    CART: "automatest_cart",
    ORDERS: "automatest_orders"
  };

  const ACCEPTED_USERS = {
    "student@automatest.org": {
      password: "Selenium2026!",
      name: "Automatest Student"
    },
    "engineer@automatest.org": {
      password: "PureWebDriver25!",
      name: "QA Engineer"
    }
  };

  const PRODUCTS = [
    {
      slug: "mechanical-keyboard",
      title: "Automatest Tactile Mechanical Keyboard",
      price: 149.00,
      category: "peripherals",
      sku: "AT-KB-01",
      description: "Hot-swappable gasket-mount mechanical keyboard tuned for all-day test authoring."
    },
    {
      slug: "wireless-mouse",
      title: "Precision Ergonomic Wireless Mouse",
      price: 89.00,
      category: "peripherals",
      sku: "AT-MS-02",
      description: "Low-latency optical sensor with contoured thumb rest and dual-host switching."
    },
    {
      slug: "4k-monitor",
      title: "27-Inch 4K IPS Coding Monitor",
      price: 399.00,
      category: "displays",
      sku: "AT-MN-03",
      description: "Crisp 163 PPI matte IPS panel with USB-C power delivery for side-by-side IDE and browser inspection."
    },
    {
      slug: "usb-c-dock",
      title: "Thunderbolt 4 Dual-4K Docking Station",
      price: 219.00,
      category: "peripherals",
      sku: "AT-DK-04",
      description: "Single-cable workstation hub with 96W host charging, 2.5GbE, and dual 4K60 outputs."
    },
    {
      slug: "studio-mic",
      title: "Cardioid USB Condenser Microphone",
      price: 129.00,
      category: "peripherals",
      sku: "AT-MC-05",
      description: "Broadcast-clarity desktop microphone with hardware mute and zero-latency headphone tap."
    },
    {
      slug: "key-light",
      title: "Bi-Color LED Desk Key Light",
      price: 119.00,
      category: "displays",
      sku: "AT-KL-06",
      description: "Edge-lit diffused studio panel adjustable from 2900K to 7000K for crisp presenter lighting."
    },
    {
      slug: "laptop-stand",
      title: "Aluminum Ventilated Laptop Riser",
      price: 59.00,
      category: "ergonomics",
      sku: "AT-LS-07",
      description: "CNC-machined anodized stand elevating notebooks to eye-level ergonomic posture."
    },
    {
      slug: "webcam-4k",
      title: "Ultra-HD 60fps Presenter Webcam",
      price: 179.00,
      category: "displays",
      sku: "AT-WC-08",
      description: " Sony STARVIS sensor webcam with fast phase-detect autofocus and privacy shutter."
    },
    {
      slug: "noise-headphones",
      title: "Studio Closed-Back Monitoring Headphones",
      price: 199.00,
      category: "peripherals",
      sku: "AT-HP-09",
      description: "Neutral reference drivers with memory-foam acoustic isolation earcups."
    },
    {
      slug: "desk-mat",
      title: "Anti-Static Wool Felt Desk Mat",
      price: 39.00,
      category: "ergonomics",
      sku: "AT-DM-10",
      description: "900x400mm merino-blend desk surface protecting wrist contact zones."
    },
    {
      slug: "monitor-arm",
      title: "Gas-Spring Single Monitor Arm",
      price: 109.00,
      category: "ergonomics",
      sku: "AT-MA-11",
      description: "Full-motion counterbalance arm with integrated cable channels for up to 34-inch displays."
    },
    {
      slug: "ergonomic-footrest",
      title: "Adjustable Under-Desk Ergonomic Footrest",
      price: 69.00,
      category: "ergonomics",
      sku: "AT-FR-12",
      description: "Tilt-rocking textured platform engineered to reduce lower-back pressure during long sessions."
    }
  ];

  function readJson(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) {
        return fallback;
      }
      const parsed = JSON.parse(raw);
      return parsed !== null && parsed !== undefined ? parsed : fallback;
    } catch (_err) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    window.localStorage.setItem(key, JSON.stringify(value));
  }

  function getUser() {
    const u = readJson(STORAGE_KEYS.USER, null);
    if (u && typeof u.email === "string" && typeof u.name === "string") {
      return u;
    }
    return null;
  }

  function getCart() {
    const c = readJson(STORAGE_KEYS.CART, []);
    return Array.isArray(c) ? c : [];
  }

  function getOrders() {
    const o = readJson(STORAGE_KEYS.ORDERS, []);
    return Array.isArray(o) ? o : [];
  }

  function formatMoney(amount) {
    return "$" + Number(amount).toFixed(2);
  }

  function generateOrderId() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let token = "";
    if (window.crypto && window.crypto.getRandomValues) {
      const buf = new Uint32Array(8);
      window.crypto.getRandomValues(buf);
      for (let i = 0; i < 8; i++) {
        token += chars[buf[i] % chars.length];
      }
    } else {
      for (let i = 0; i < 8; i++) {
        token += chars[Math.floor(Math.random() * chars.length)];
      }
    }
    return "ORD-" + token;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // DOM Elements
  const loginView = document.getElementById("login-view");
  const loginForm = document.getElementById("login-form");
  const usernameInput = document.getElementById("username");
  const passwordInput = document.getElementById("password");
  const loginError = document.getElementById("login-error");

  const appShell = document.getElementById("app-shell");
  const navUser = document.getElementById("nav-user");
  const navProductsBtn = document.getElementById("nav-products");
  const navCartBtn = document.getElementById("nav-cart");
  const navOrdersBtn = document.getElementById("nav-orders");
  const logoutBtn = document.getElementById("logout-btn");
  const cartBadge = document.getElementById("cart-badge");

  const productsSection = document.getElementById("products-section");
  const cartSection = document.getElementById("cart-section");
  const orderConfirmationSection = document.getElementById("order-confirmation");
  const ordersSection = document.getElementById("orders-section");

  const searchInput = document.getElementById("search-input");
  const categoryFilter = document.getElementById("category-filter");
  const productGrid = document.getElementById("product-grid");

  const emptyCartMsg = document.getElementById("empty-cart-msg");
  const cartItemsContainer = document.getElementById("cart-items");
  const cartTotalEl = document.getElementById("cart-total");
  const shippingPanel = document.getElementById("shipping-panel");
  const fullNameInput = document.getElementById("full-name");
  const streetAddressInput = document.getElementById("street-address");
  const cityInput = document.getElementById("city");
  const countrySelect = document.getElementById("country");
  const placeOrderBtn = document.getElementById("place-order-btn");

  const orderIdEl = document.getElementById("order-id");
  const orderStatusEl = document.getElementById("order-status");
  const orderTotalEl = document.getElementById("order-total");
  const viewOrdersBtn = document.getElementById("view-orders-btn");

  const noOrdersMsg = document.getElementById("no-orders-msg");
  const ordersList = document.getElementById("orders-list");
  const clearOrdersBtn = document.getElementById("clear-orders-btn");

  function updateCartBadge() {
    const cart = getCart();
    const count = cart.reduce(function (acc, item) {
      return acc + (Number(item.qty) || 0);
    }, 0);
    cartBadge.textContent = String(count);
  }

  function showAuthenticatedSection(sectionName) {
    productsSection.classList.add("hidden");
    cartSection.classList.add("hidden");
    orderConfirmationSection.classList.add("hidden");
    ordersSection.classList.add("hidden");

    navProductsBtn.classList.remove("active");
    navCartBtn.classList.remove("active");
    navOrdersBtn.classList.remove("active");

    if (sectionName === "cart") {
      renderCart();
      cartSection.classList.remove("hidden");
      navCartBtn.classList.add("active");
    } else if (sectionName === "confirmation") {
      orderConfirmationSection.classList.remove("hidden");
    } else if (sectionName === "orders") {
      renderOrders();
      ordersSection.classList.remove("hidden");
      navOrdersBtn.classList.add("active");
    } else {
      renderProducts();
      productsSection.classList.remove("hidden");
      navProductsBtn.classList.add("active");
    }
  }

  function renderProducts() {
    const query = (searchInput.value || "").trim().toLowerCase();
    const category = categoryFilter.value || "all";

    const filtered = PRODUCTS.filter(function (p) {
      const matchesCategory = category === "all" || p.category === category;
      const matchesQuery =
        !query ||
        p.title.toLowerCase().indexOf(query) !== -1 ||
        p.slug.toLowerCase().indexOf(query) !== -1 ||
        p.description.toLowerCase().indexOf(query) !== -1;
      return matchesCategory && matchesQuery;
    });

    productGrid.innerHTML = filtered
      .map(function (p) {
        return (
          '<article class="product-card" id="card-' + p.slug + '" data-testid="product-card-' + p.slug + '" data-slug="' + p.slug + '">' +
            '<div>' +
              '<div class="product-visual">' +
                '<span class="category-badge">' + escapeHtml(p.category) + '</span>' +
                '<span class="sku-code mono">' + escapeHtml(p.sku) + '</span>' +
              '</div>' +
              '<h3 class="product-title" data-testid="title-' + p.slug + '">' + escapeHtml(p.title) + '</h3>' +
              '<p class="product-desc">' + escapeHtml(p.description) + '</p>' +
            '</div>' +
            '<div class="product-footer">' +
              '<p class="product-price" data-testid="price-' + p.slug + '">' + formatMoney(p.price) + '</p>' +
              '<button class="add-to-cart-btn" id="add-' + p.slug + '" data-testid="add-to-cart-' + p.slug + '" data-add-slug="' + p.slug + '" type="button">Add to Cart</button>' +
            '</div>' +
          '</article>'
        );
      })
      .join("");
  }

  function addToCart(slug) {
    const product = PRODUCTS.find(function (p) {
      return p.slug === slug;
    });
    if (!product) {
      return;
    }
    const cart = getCart();
    const existing = cart.find(function (item) {
      return item.slug === slug;
    });
    if (existing) {
      existing.qty = (Number(existing.qty) || 0) + 1;
    } else {
      cart.push({
        slug: product.slug,
        title: product.title,
        price: product.price,
        qty: 1
      });
    }
    writeJson(STORAGE_KEYS.CART, cart);
    updateCartBadge();
  }

  function updateCartItemQty(slug, delta) {
    const cart = getCart();
    const idx = cart.findIndex(function (item) {
      return item.slug === slug;
    });
    if (idx === -1) {
      return;
    }
    const nextQty = (Number(cart[idx].qty) || 0) + delta;
    if (nextQty <= 0) {
      cart.splice(idx, 1);
    } else {
      cart[idx].qty = nextQty;
    }
    writeJson(STORAGE_KEYS.CART, cart);
    updateCartBadge();
    renderCart();
  }

  function removeCartItem(slug) {
    const cart = getCart().filter(function (item) {
      return item.slug !== slug;
    });
    writeJson(STORAGE_KEYS.CART, cart);
    updateCartBadge();
    renderCart();
  }

  function renderCart() {
    const cart = getCart();
    const total = cart.reduce(function (sum, item) {
      return sum + Number(item.price) * Number(item.qty);
    }, 0);

    cartTotalEl.textContent = formatMoney(total);

    if (cart.length === 0) {
      emptyCartMsg.classList.remove("hidden");
      cartItemsContainer.innerHTML = "";
      shippingPanel.classList.add("hidden");
      return;
    }

    emptyCartMsg.classList.add("hidden");
    shippingPanel.classList.remove("hidden");

    cartItemsContainer.innerHTML = cart
      .map(function (item) {
        return (
          '<div class="cart-item" data-testid="cart-item-' + escapeHtml(item.slug) + '">' +
            '<div class="cart-item-info">' +
              '<span class="cart-item-title" data-testid="cart-title-' + escapeHtml(item.slug) + '">' + escapeHtml(item.title) + '</span>' +
              '<span class="cart-item-unit">' + formatMoney(item.price) + ' each</span>' +
            '</div>' +
            '<div class="cart-item-controls">' +
              '<button class="qty-btn" data-testid="qty-dec-' + escapeHtml(item.slug) + '" data-action="dec" data-slug="' + escapeHtml(item.slug) + '" type="button">-</button>' +
              '<span class="cart-item-qty" data-testid="cart-qty-' + escapeHtml(item.slug) + '">' + Number(item.qty) + '</span>' +
              '<button class="qty-btn" data-testid="qty-inc-' + escapeHtml(item.slug) + '" data-action="inc" data-slug="' + escapeHtml(item.slug) + '" type="button">+</button>' +
              '<button class="remove-btn" data-testid="remove-item-' + escapeHtml(item.slug) + '" data-action="remove" data-slug="' + escapeHtml(item.slug) + '" type="button">Remove</button>' +
            '</div>' +
          '</div>'
        );
      })
      .join("");
  }

  function placeOrder() {
    const cart = getCart();
    if (cart.length === 0) {
      return;
    }
    const totalAmount = cart.reduce(function (sum, item) {
      return sum + Number(item.price) * Number(item.qty);
    }, 0);
    const formattedTotal = formatMoney(totalAmount);
    const orderId = generateOrderId();
    const orderRecord = {
      orderId: orderId,
      status: "Confirmed",
      total: formattedTotal,
      customerName: (fullNameInput.value || "Automatest Student").trim(),
      address: (streetAddressInput.value || "Sheikh Zayed Tech Park, Building 4").trim(),
      city: (cityInput.value || "Giza").trim(),
      country: countrySelect.value || "Egypt",
      items: cart,
      createdAt: new Date().toISOString()
    };

    const orders = getOrders();
    orders.unshift(orderRecord);
    writeJson(STORAGE_KEYS.ORDERS, orders);
    writeJson(STORAGE_KEYS.CART, []);
    updateCartBadge();

    orderIdEl.textContent = orderRecord.orderId;
    orderStatusEl.textContent = orderRecord.status;
    orderTotalEl.textContent = orderRecord.total;

    renderOrders();
    showAuthenticatedSection("confirmation");
  }

  function renderOrders() {
    const orders = getOrders();
    if (orders.length === 0) {
      noOrdersMsg.classList.remove("hidden");
      ordersList.innerHTML = "";
      return;
    }

    noOrdersMsg.classList.add("hidden");
    ordersList.innerHTML = orders
      .map(function (ord) {
        const metaParts = [ord.customerName, ord.city, ord.country].filter(Boolean);
        return (
          '<div class="order-row" data-testid="order-row" data-order-id="' + escapeHtml(ord.orderId) + '">' +
            '<span class="order-row-id" data-testid="order-row-id">' + escapeHtml(ord.orderId) + '</span>' +
            '<span class="order-row-meta">' + escapeHtml(metaParts.join(" · ")) + '</span>' +
            '<span class="order-row-status" data-testid="order-row-status">' + escapeHtml(ord.status || "Confirmed") + '</span>' +
            '<span class="order-row-total" data-testid="order-row-total">' + escapeHtml(ord.total) + '</span>' +
          '</div>'
        );
      })
      .join("");
  }

  function syncAuthView() {
    const user = getUser();
    if (!user) {
      appShell.classList.add("hidden");
      loginView.classList.remove("hidden");
      return;
    }

    loginView.classList.add("hidden");
    loginError.classList.add("hidden");
    appShell.classList.remove("hidden");
    navUser.textContent = user.name;

    updateCartBadge();
    renderProducts();
    renderCart();
    renderOrders();

    const hash = (window.location.hash || "").replace(/^#/, "");
    if (hash === "orders") {
      showAuthenticatedSection("orders");
    } else if (hash === "cart") {
      showAuthenticatedSection("cart");
    } else {
      showAuthenticatedSection("products");
    }
  }

  // Event Listeners
  loginForm.addEventListener("submit", function (e) {
    e.preventDefault();
    const email = (usernameInput.value || "").trim();
    const password = passwordInput.value || "";
    const matched = ACCEPTED_USERS[email];

    if (!matched || matched.password !== password) {
      loginError.textContent = "Invalid email or password. Please try again.";
      loginError.classList.remove("hidden");
      return;
    }

    loginError.classList.add("hidden");
    writeJson(STORAGE_KEYS.USER, {
      email: email,
      name: matched.name
    });
    passwordInput.value = "";
    syncAuthView();
  });

  logoutBtn.addEventListener("click", function () {
    window.localStorage.removeItem(STORAGE_KEYS.USER);
    usernameInput.value = "";
    passwordInput.value = "";
    loginError.classList.add("hidden");
    if (window.location.hash) {
      window.history.replaceState(null, "", window.location.pathname);
    }
    syncAuthView();
  });

  navProductsBtn.addEventListener("click", function () {
    showAuthenticatedSection("products");
  });

  navCartBtn.addEventListener("click", function () {
    showAuthenticatedSection("cart");
  });

  navOrdersBtn.addEventListener("click", function () {
    showAuthenticatedSection("orders");
  });

  viewOrdersBtn.addEventListener("click", function () {
    showAuthenticatedSection("orders");
  });

  searchInput.addEventListener("input", renderProducts);
  categoryFilter.addEventListener("change", renderProducts);

  productGrid.addEventListener("click", function (e) {
    const btn = e.target.closest("[data-add-slug]");
    if (!btn) {
      return;
    }
    addToCart(btn.getAttribute("data-add-slug"));
  });

  cartItemsContainer.addEventListener("click", function (e) {
    const btn = e.target.closest("button[data-action]");
    if (!btn) {
      return;
    }
    const slug = btn.getAttribute("data-slug");
    const action = btn.getAttribute("data-action");
    if (action === "inc") {
      updateCartItemQty(slug, 1);
    } else if (action === "dec") {
      updateCartItemQty(slug, -1);
    } else if (action === "remove") {
      removeCartItem(slug);
    }
  });

  fullNameInput.addEventListener("input", function () {
    fullNameInput.dataset.dirty = "true";
  });

  placeOrderBtn.addEventListener("click", placeOrder);

  clearOrdersBtn.addEventListener("click", function () {
    window.localStorage.removeItem(STORAGE_KEYS.ORDERS);
    renderOrders();
  });

  // Boot
  syncAuthView();
})();
