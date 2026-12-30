(function () {
  "use strict";

  var STORAGE_KEY = "automatest_lab_mode";
  var SESSION_STORAGE_KEY = "automatest_lab_session";
  var LATENCY_DELAY_MS = 350;
  var STALE_DOM_DELAY_MS = 180;
  var VALID_MODES = {
    latency: "Latency (350ms async wait)",
    "stale-dom": "Stale DOM (controlled re-render)",
    "retry-once": "HTTP 429 Retry-Once"
  };

  function readStoredMode() {
    try {
      var val = window.localStorage.getItem(STORAGE_KEY);
      if (val && Object.prototype.hasOwnProperty.call(VALID_MODES, val)) {
        return val;
      }
    } catch (_err) {
      // Ignore storage access restrictions
    }
    return null;
  }

  function writeStoredMode(mode) {
    try {
      if (mode) {
        window.localStorage.setItem(STORAGE_KEY, mode);
      } else {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch (_err) {
      // Ignore storage access restrictions
    }
  }

  function readQueryLabParam() {
    if (!window.location || !window.location.search) {
      return null;
    }
    try {
      var params = new URLSearchParams(window.location.search);
      var raw = params.get("lab");
      return raw === null ? null : raw.trim().toLowerCase();
    } catch (_err) {
      return null;
    }
  }

  function readTabSessionId() {
    try {
      return window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    } catch (_err) {
      return null;
    }
  }

  function writeTabSessionId(sessionId) {
    try {
      if (sessionId) {
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, sessionId);
      } else {
        window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      }
    } catch (_err) {
      // Ignore storage access restrictions
    }
  }

  function stripLabQueryParam() {
    if (!window.history || typeof window.history.replaceState !== "function") {
      return;
    }
    try {
      var url = new URL(window.location.href);
      if (url.searchParams.has("lab")) {
        url.searchParams.delete("lab");
        var nextSearch = url.searchParams.toString();
        var nextUrl = url.pathname + (nextSearch ? "?" + nextSearch : "") + url.hash;
        window.history.replaceState(null, "", nextUrl);
      }
    } catch (_err) {
      // Ignore URL manipulation failures
    }
  }

  function resetServerSession(sessionId) {
    if (!sessionId || typeof window.fetch !== "function") {
      return;
    }
    window.fetch("/__lab/reset?session=" + encodeURIComponent(sessionId), { method: "POST" })
      .then(function (resp) {
        return resp.text();
      })
      .catch(function () {
        // Ignore cleanup errors
      });
  }

  function resolveInitialMode() {
    var queryParam = readQueryLabParam();
    if (queryParam === "off" || queryParam === "none" || queryParam === "reset") {
      writeStoredMode(null);
      stripLabQueryParam();
      var prevSession = readTabSessionId();
      if (prevSession) {
        writeTabSessionId(null);
        resetServerSession(prevSession);
      }
      return null;
    }
    if (queryParam && Object.prototype.hasOwnProperty.call(VALID_MODES, queryParam)) {
      writeStoredMode(queryParam);
      return queryParam;
    }
    return readStoredMode();
  }

  var activeMode = resolveInitialMode();
  // Strictly disabled by default: zero timers, zero listeners, zero DOM changes when inactive.
  if (!activeMode) {
    return;
  }

  var root = document.documentElement;
  var appShell = document.getElementById("app-shell");
  var productsSection = document.getElementById("products-section");
  var cartSection = document.getElementById("cart-section");
  var banner = document.getElementById("lab-banner");
  var modeLabel = document.getElementById("lab-mode-label");
  var liveStatus = document.getElementById("lab-live-status");
  var resetBtn = document.getElementById("lab-reset-btn");
  var logoutBtn = document.getElementById("logout-btn");
  var productGrid = document.getElementById("product-grid");
  var cartItems = document.getElementById("cart-items");
  var placeOrderBtn = document.getElementById("place-order-btn");
  var categoryFilter = document.getElementById("category-filter");
  var navProductsBtn = document.getElementById("nav-products");
  var navCartBtn = document.getElementById("nav-cart");
  var loginForm = document.getElementById("login-form");

  var activeTimers = [];
  var containerTimers = Object.create(null);
  var bypassOrderClick = false;
  var bypassAddClick = false;
  var retryInFlight = false;
  var retrySessionCounter = 0;
  var retrySessionId = buildSessionId();
  var staleGeneration = 0;
  var retryAlertEl = null;

  function isAuthenticatedShellVisible() {
    return Boolean(appShell && !appShell.classList.contains("hidden"));
  }

  function isSectionVisible(sectionEl) {
    return Boolean(isAuthenticatedShellVisible() && sectionEl && !sectionEl.classList.contains("hidden"));
  }

  function buildSessionId() {
    retrySessionCounter += 1;
    var entropy = "";
    if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      var buf = new Uint32Array(2);
      window.crypto.getRandomValues(buf);
      entropy = buf[0].toString(16) + buf[1].toString(16);
    } else {
      entropy = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    }
    var id = "lab-" + entropy + "-" + retrySessionCounter;
    writeTabSessionId(id);
    return id;
  }

  function cancelTimer(id) {
    if (id == null) {
      return;
    }
    window.clearTimeout(id);
    var idx = activeTimers.indexOf(id);
    if (idx !== -1) {
      activeTimers.splice(idx, 1);
    }
  }

  function scheduleContainerTimer(slotKey, fn, delayMs) {
    if (containerTimers[slotKey] != null) {
      cancelTimer(containerTimers[slotKey]);
    }
    var id = scheduleTimer(function () {
      if (containerTimers[slotKey] === id) {
        delete containerTimers[slotKey];
      }
      fn();
    }, delayMs);
    containerTimers[slotKey] = id;
    return id;
  }

  function scheduleTimer(fn, delayMs) {
    var id = window.setTimeout(function () {
      var idx = activeTimers.indexOf(id);
      if (idx !== -1) {
        activeTimers.splice(idx, 1);
      }
      if (!activeMode) {
        return;
      }
      fn();
    }, delayMs);
    activeTimers.push(id);
    return id;
  }

  function clearAllTimers() {
    while (activeTimers.length > 0) {
      window.clearTimeout(activeTimers.pop());
    }
    containerTimers = Object.create(null);
  }

  function setLabState(state, message) {
    if (!activeMode) {
      return;
    }
    root.dataset.labMode = activeMode;
    root.dataset.labState = state;
    if (liveStatus && typeof message === "string") {
      liveStatus.textContent = message;
    }
  }

  function setReadyIfIdle(message) {
    if (!activeMode) {
      return;
    }
    if (Object.keys(containerTimers).length === 0) {
      setLabState("ready", message);
    } else if (liveStatus && typeof message === "string") {
      liveStatus.textContent = message;
    }
  }

  function setContainerBusy(el, busy) {
    if (!el) {
      return;
    }
    if (busy) {
      el.setAttribute("aria-busy", "true");
      el.classList.add("lab-loading");
    } else {
      el.removeAttribute("aria-busy");
      el.classList.remove("lab-loading");
    }
  }

  function ensureRetryAlert() {
    if (retryAlertEl || !placeOrderBtn || !placeOrderBtn.parentNode) {
      return retryAlertEl;
    }
    retryAlertEl = document.createElement("div");
    retryAlertEl.setAttribute("id", "lab-retry-alert");
    retryAlertEl.setAttribute("data-testid", "lab-retry-alert");
    retryAlertEl.setAttribute("role", "alert");
    retryAlertEl.className = "login-error hidden";
    retryAlertEl.textContent = "Rate limited (HTTP 429). Please retry confirming your order.";
    placeOrderBtn.parentNode.insertBefore(retryAlertEl, placeOrderBtn);
    return retryAlertEl;
  }

  function setRetryAlertVisible(visible, text) {
    var el = ensureRetryAlert();
    if (!el) {
      return;
    }
    if (typeof text === "string" && text.length > 0) {
      el.textContent = text;
    }
    if (visible) {
      el.classList.remove("hidden");
    } else {
      el.classList.add("hidden");
    }
  }

  function showBanner() {
    if (!banner) {
      return;
    }
    if (modeLabel) {
      modeLabel.textContent = "Wait-Lab: " + VALID_MODES[activeMode];
    }
    banner.classList.remove("hidden");
  }

  function resetLabMode() {
    var sessionToReset = retrySessionId;
    activeMode = null;
    retryInFlight = false;
    clearAllTimers();
    writeStoredMode(null);
    writeTabSessionId(null);
    stripLabQueryParam();
    setContainerBusy(productGrid, false);
    setContainerBusy(cartItems, false);
    if (placeOrderBtn) {
      placeOrderBtn.disabled = false;
      placeOrderBtn.removeAttribute("aria-busy");
    }
    if (retryAlertEl) {
      retryAlertEl.classList.add("hidden");
    }
    var tagged = document.querySelectorAll("[data-lab-generation]");
    for (var i = 0; i < tagged.length; i++) {
      tagged[i].removeAttribute("data-lab-generation");
    }
    delete root.dataset.labMode;
    delete root.dataset.labState;
    delete root.dataset.labDomGeneration;
    delete root.dataset.labHttpStatus;
    if (banner) {
      banner.classList.add("hidden");
    }
    var shopStatus = document.getElementById("shop-live-status");
    if (shopStatus) {
      shopStatus.textContent = "Wait-Lab mode reset.";
    }
    resetServerSession(sessionToReset);
  }

  function findAddButtonBySlug(slug) {
    if (!productGrid || !slug) {
      return null;
    }
    var buttons = productGrid.querySelectorAll("[data-add-slug]");
    for (var i = 0; i < buttons.length; i++) {
      if (buttons[i].getAttribute("data-add-slug") === slug) {
        return buttons[i];
      }
    }
    return null;
  }

  function runLatencyHydration(slotKey, container, label) {
    if (!container || !isAuthenticatedShellVisible()) {
      return;
    }
    setContainerBusy(container, true);
    var lockOrderBtn = container === cartItems && placeOrderBtn;
    if (lockOrderBtn) {
      placeOrderBtn.disabled = true;
      placeOrderBtn.setAttribute("aria-busy", "true");
    }
    setLabState("loading", "Loading " + label + " (" + LATENCY_DELAY_MS + "ms delay)...");
    scheduleContainerTimer(slotKey, function () {
      setContainerBusy(container, false);
      if (lockOrderBtn) {
        placeOrderBtn.disabled = false;
        placeOrderBtn.removeAttribute("aria-busy");
      }
      setReadyIfIdle(label + " ready (" + LATENCY_DELAY_MS + "ms).");
    }, LATENCY_DELAY_MS);
  }

  function findFocusMatch(container, focusId, focusTestId) {
    if (!container) {
      return null;
    }
    var nodes = container.querySelectorAll("[id],[data-testid]");
    for (var i = 0; i < nodes.length; i++) {
      if (focusId && nodes[i].getAttribute("id") === focusId) {
        return nodes[i];
      }
      if (focusTestId && nodes[i].getAttribute("data-testid") === focusTestId) {
        return nodes[i];
      }
    }
    return null;
  }

  function scheduleStaleDomRefresh(slotKey, container, label) {
    if (!container || activeMode !== "stale-dom" || !isAuthenticatedShellVisible()) {
      return;
    }
    setLabState("stabilizing", "Refreshing " + label + " DOM...");
    scheduleContainerTimer(slotKey, function () {
      if (!container || activeMode !== "stale-dom" || !isAuthenticatedShellVisible()) {
        return;
      }
      var children = Array.prototype.slice.call(container.children);
      if (children.length > 0) {
        var activeEl = document.activeElement;
        var restoreFocus = Boolean(activeEl && container.contains(activeEl));
        var focusId = restoreFocus ? activeEl.getAttribute("id") : null;
        var focusTestId = restoreFocus ? activeEl.getAttribute("data-testid") : null;

        staleGeneration += 1;
        for (var i = 0; i < children.length; i++) {
          var current = children[i];
          if (!current.parentNode) {
            continue;
          }
          var replacement = current.cloneNode(true);
          replacement.setAttribute("data-lab-generation", String(staleGeneration));
          current.parentNode.replaceChild(replacement, current);
        }
        if (restoreFocus && (focusId || focusTestId)) {
          var focusTarget = findFocusMatch(container, focusId, focusTestId);
          if (focusTarget && typeof focusTarget.focus === "function") {
            focusTarget.focus();
          }
        }
        root.dataset.labDomGeneration = String(staleGeneration);
        setReadyIfIdle("DOM refreshed (generation " + staleGeneration + ").");
      } else {
        setReadyIfIdle(label + " ready.");
      }
    }, STALE_DOM_DELAY_MS);
  }

  function initLatencyPreset() {
    if (isAuthenticatedShellVisible()) {
      runLatencyHydration("catalog", productGrid, "Catalog");
    } else {
      setLabState("ready", "Latency lab armed (" + LATENCY_DELAY_MS + "ms).");
    }

    document.addEventListener("click", function (ev) {
      if (activeMode !== "latency") {
        return;
      }
      var target = ev && ev.target;
      if (!target || typeof target.closest !== "function") {
        return;
      }

      var addBtn = target.closest("[data-add-slug]");
      if (addBtn) {
        if (bypassAddClick) {
          bypassAddClick = false;
          return;
        }
        ev.stopImmediatePropagation();
        ev.preventDefault();
        var slug = addBtn.getAttribute("data-add-slug");
        setContainerBusy(productGrid, true);
        setLabState("loading", "Adding item (" + LATENCY_DELAY_MS + "ms delay)...");
        scheduleContainerTimer("catalog", function () {
          setContainerBusy(productGrid, false);
          if (!isSectionVisible(productsSection)) {
            setReadyIfIdle("Add-to-cart cancelled (navigated away).");
            return;
          }
          var freshBtn = findAddButtonBySlug(slug);
          if (freshBtn) {
            bypassAddClick = true;
            try {
              freshBtn.click();
            } finally {
              bypassAddClick = false;
            }
            setReadyIfIdle("Item added to cart (" + LATENCY_DELAY_MS + "ms).");
          } else {
            setReadyIfIdle("Add-to-cart cancelled (item no longer visible).");
          }
        }, LATENCY_DELAY_MS);
        return;
      }

      if (placeOrderBtn && (target === placeOrderBtn || placeOrderBtn.contains(target))) {
        if (bypassOrderClick) {
          bypassOrderClick = false;
          return;
        }
        ev.stopImmediatePropagation();
        ev.preventDefault();
        placeOrderBtn.disabled = true;
        placeOrderBtn.setAttribute("aria-busy", "true");
        setLabState("loading", "Confirming order (" + LATENCY_DELAY_MS + "ms delay)...");
        scheduleContainerTimer("checkout", function () {
          placeOrderBtn.disabled = false;
          placeOrderBtn.removeAttribute("aria-busy");
          if (!isSectionVisible(cartSection)) {
            setReadyIfIdle("Checkout cancelled (navigated away).");
            return;
          }
          bypassOrderClick = true;
          try {
            placeOrderBtn.click();
          } finally {
            bypassOrderClick = false;
          }
          setReadyIfIdle("Order confirmed (" + LATENCY_DELAY_MS + "ms).");
        }, LATENCY_DELAY_MS);
      }
    }, true);

    if (categoryFilter) {
      categoryFilter.addEventListener("change", function () {
        if (activeMode !== "latency") {
          return;
        }
        runLatencyHydration("catalog", productGrid, "Filtered catalog");
      });
    }

    if (navProductsBtn) {
      navProductsBtn.addEventListener("click", function () {
        if (activeMode === "latency") {
          runLatencyHydration("catalog", productGrid, "Catalog");
        }
      });
    }

    if (navCartBtn) {
      navCartBtn.addEventListener("click", function () {
        if (activeMode === "latency") {
          runLatencyHydration("cart", cartItems, "Cart");
        }
      });
    }

    if (loginForm) {
      loginForm.addEventListener("submit", function () {
        if (activeMode === "latency" && isAuthenticatedShellVisible()) {
          runLatencyHydration("catalog", productGrid, "Catalog");
        }
      });
    }
  }

  function initStaleDomPreset() {
    root.dataset.labDomGeneration = "0";
    if (isAuthenticatedShellVisible()) {
      scheduleStaleDomRefresh("catalog", productGrid, "catalog");
    } else {
      setLabState("ready", "Stale DOM lab armed (" + STALE_DOM_DELAY_MS + "ms).");
    }

    if (navProductsBtn) {
      navProductsBtn.addEventListener("click", function () {
        scheduleStaleDomRefresh("catalog", productGrid, "catalog");
      });
    }
    if (navCartBtn) {
      navCartBtn.addEventListener("click", function () {
        scheduleStaleDomRefresh("cart", cartItems, "cart");
      });
    }
    if (categoryFilter) {
      categoryFilter.addEventListener("change", function () {
        scheduleStaleDomRefresh("catalog", productGrid, "catalog");
      });
    }
    if (loginForm) {
      loginForm.addEventListener("submit", function () {
        if (isAuthenticatedShellVisible()) {
          scheduleStaleDomRefresh("catalog", productGrid, "catalog");
        }
      });
    }
  }

  function initRetryOncePreset() {
    setLabState("ready", "Checkout will return HTTP 429 once before confirming.");

    document.addEventListener("click", function (ev) {
      if (activeMode !== "retry-once" || !placeOrderBtn) {
        return;
      }
      var target = ev && ev.target;
      if (!target || (target !== placeOrderBtn && !placeOrderBtn.contains(target))) {
        return;
      }
      if (bypassOrderClick) {
        bypassOrderClick = false;
        return;
      }
      ev.stopImmediatePropagation();
      ev.preventDefault();
      if (retryInFlight) {
        return;
      }

      retryInFlight = true;
      placeOrderBtn.disabled = true;
      placeOrderBtn.setAttribute("aria-busy", "true");
      setLabState("loading", "Submitting checkout request...");

      window.fetch("/__lab/retry-once?session=" + encodeURIComponent(retrySessionId), {
        method: "POST"
      })
        .then(function (resp) {
          return resp.json().catch(function () {
            return {};
          }).then(function (payload) {
            return { status: resp.status, payload: payload };
          });
        })
        .then(function (result) {
          retryInFlight = false;
          placeOrderBtn.disabled = false;
          placeOrderBtn.removeAttribute("aria-busy");
          if (!activeMode) {
            return;
          }
          root.dataset.labHttpStatus = String(result.status);
          if (result.status === 429) {
            var msg = (result.payload && result.payload.message)
              ? result.payload.message
              : "Rate limited (HTTP 429). Please retry confirming your order.";
            setRetryAlertVisible(true, msg);
            setLabState("retry-required", "HTTP 429 received. Retry Confirm Order to recover.");
            return;
          }
          if (result.status === 200) {
            setRetryAlertVisible(false);
            retrySessionId = buildSessionId();
            bypassOrderClick = true;
            try {
              placeOrderBtn.click();
            } finally {
              bypassOrderClick = false;
            }
            setLabState("ready", "Order confirmed after HTTP 429 retry.");
            return;
          }
          setRetryAlertVisible(true, "Unexpected checkout status (" + result.status + "). Please retry.");
          setLabState("retry-required", "Unexpected status " + result.status + ".");
        })
        .catch(function () {
          retryInFlight = false;
          placeOrderBtn.disabled = false;
          placeOrderBtn.removeAttribute("aria-busy");
          if (!activeMode) {
            return;
          }
          setRetryAlertVisible(true, "Checkout request interrupted. Please retry.");
          setLabState("retry-required", "Checkout request interrupted.");
        });
    }, true);
  }

  if (resetBtn) {
    resetBtn.addEventListener("click", resetLabMode);
  }

  if (logoutBtn) {
    logoutBtn.addEventListener("click", function () {
      if (!activeMode) {
        return;
      }
      clearAllTimers();
      setContainerBusy(productGrid, false);
      setContainerBusy(cartItems, false);
      if (placeOrderBtn) {
        placeOrderBtn.disabled = false;
        placeOrderBtn.removeAttribute("aria-busy");
      }
      if (retryAlertEl) {
        retryAlertEl.classList.add("hidden");
      }
      setLabState("ready", "Signed out.");
    });
  }

  root.dataset.labMode = activeMode;
  showBanner();

  if (activeMode === "latency") {
    initLatencyPreset();
  } else if (activeMode === "stale-dom") {
    initStaleDomPreset();
  } else if (activeMode === "retry-once") {
    initRetryOncePreset();
  }
})();
