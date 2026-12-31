(function () {
  "use strict";

  var STORAGE_KEY = "automatest_theme";
  var RESET_STORAGE_KEYS = [
    "automatest_user",
    "automatest_cart",
    "automatest_orders",
    "automatest_lab_mode"
  ];
  var LIGHT_LOCKUP = "/automatest-lockup-light.svg";
  var DARK_LOCKUP = "/automatest-lockup-dark.svg";
  var CONFIRM_PULSE_MS = 220;
  var OPTICAL_SWAP_MS = 180;
  var modalTriggerEl = null;
  var root = document.documentElement;
  var darkQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)")
      : null;
  var reducedMotionQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;

  function isReducedMotion() {
    return Boolean(reducedMotionQuery && reducedMotionQuery.matches);
  }

  function readStoredTheme() {
    try {
      var val = window.localStorage.getItem(STORAGE_KEY);
      if (val === "light" || val === "dark") {
        return val;
      }
    } catch (_err) {
      // Ignore storage access restrictions
    }
    return null;
  }

  function writeStoredTheme(theme) {
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch (_err) {
      // Ignore storage access restrictions
    }
  }

  function systemTheme() {
    return darkQuery && darkQuery.matches ? "dark" : "light";
  }

  function resolveInitialTheme() {
    return readStoredTheme() || systemTheme();
  }

  function syncPictureLockup(picture, theme, hasExplicitOverride) {
    if (!picture) {
      return;
    }
    var isDark = theme === "dark";
    var darkSource = picture.querySelector(".brand-lockup-dark-source");
    var lightSource = picture.querySelector(".brand-lockup-light-source");
    var img = picture.querySelector("img");

    if (hasExplicitOverride) {
      if (darkSource) {
        darkSource.setAttribute("media", isDark ? "all" : "not all");
      }
      if (lightSource) {
        lightSource.setAttribute("media", isDark ? "not all" : "all");
      }
    } else {
      if (darkSource) {
        darkSource.setAttribute("media", "(prefers-color-scheme: dark)");
      }
      if (lightSource) {
        lightSource.setAttribute("media", "(prefers-color-scheme: light)");
      }
    }

    if (img) {
      var desiredSrc = isDark ? DARK_LOCKUP : LIGHT_LOCKUP;
      if (img.getAttribute("src") !== desiredSrc) {
        img.setAttribute("src", desiredSrc);
      }
    }
  }

  function syncControls(theme) {
    var isDark = theme === "dark";
    var explicit = readStoredTheme() !== null;
    var toggles = document.querySelectorAll("[data-theme-toggle]");
    for (var i = 0; i < toggles.length; i++) {
      toggles[i].setAttribute("aria-pressed", isDark ? "true" : "false");
    }

    var lockups = document.querySelectorAll('picture[data-dual-lockup="true"]');
    for (var j = 0; j < lockups.length; j++) {
      syncPictureLockup(lockups[j], theme, explicit);
    }
  }

  function announceStatus(message) {
    var region = document.getElementById("shop-live-status");
    if (!region) {
      return;
    }
    region.textContent = region.textContent === message ? message + "\u200B" : message;
  }

  function triggerTransientClass(el, className, attrName, durationMs) {
    if (!el) {
      return;
    }
    var reduced = isReducedMotion();
    el.classList.remove(className);
    el.setAttribute(attrName, "active");
    if (el._caliberTimer) {
      window.clearTimeout(el._caliberTimer);
      el._caliberTimer = null;
    }
    if (!reduced) {
      // Force layout reflow so rapid consecutive clicks restart the single-shot keyframe cleanly.
      void el.offsetWidth;
    }
    el.classList.add(className);

    var clearDelay = reduced ? 60 : durationMs;
    el._caliberTimer = window.setTimeout(function () {
      el.classList.remove(className);
      el.removeAttribute(attrName);
      el._caliberTimer = null;
    }, clearDelay);
  }

  function triggerOpticalIconSwap(toggleBtn) {
    if (!toggleBtn) {
      return;
    }
    var icon = toggleBtn.querySelector(".theme-toggle-icon");
    triggerTransientClass(icon, "is-optical-swap", "data-optical-swap", OPTICAL_SWAP_MS);
  }

  function triggerConfirmPulse(addBtn) {
    if (!addBtn) {
      return;
    }
    triggerTransientClass(addBtn, "is-confirm-pulse", "data-confirm-pulse", CONFIRM_PULSE_MS);
    var badge = document.getElementById("cart-badge");
    if (badge) {
      triggerTransientClass(badge, "is-confirm-pulse", "data-confirm-pulse", CONFIRM_PULSE_MS);
    }
    var slug = addBtn.getAttribute("data-add-slug") || "item";
    var card = addBtn.closest(".product-card");
    var titleEl = card ? card.querySelector(".product-title") : null;
    var title = titleEl ? titleEl.textContent.trim() : slug;
    var count = badge ? badge.textContent.trim() : "";
    announceStatus("Added " + title + " to cart" + (count ? " (" + count + " in cart)." : "."));
  }

  function applyTheme(theme, persist) {
    var normalized = theme === "dark" ? "dark" : "light";
    root.setAttribute("data-theme", normalized);
    if (persist) {
      writeStoredTheme(normalized);
    }
    if (document.body) {
      syncControls(normalized);
    }
  }

  // Apply synchronously in <head> before first paint to prevent flash-of-wrong-theme.
  var activeTheme = resolveInitialTheme();
  applyTheme(activeTheme, false);

  // Sync <picture> lockups immediately as they parse when an explicit stored theme overrides OS preference.
  var earlyObserver = null;
  if (readStoredTheme() !== null && typeof MutationObserver === "function") {
    earlyObserver = new MutationObserver(function () {
      var lockups = document.querySelectorAll('picture[data-dual-lockup="true"]');
      for (var i = 0; i < lockups.length; i++) {
        syncPictureLockup(lockups[i], root.getAttribute("data-theme") || activeTheme, true);
      }
    });
    earlyObserver.observe(root, { childList: true, subtree: true });
  }

  document.addEventListener("DOMContentLoaded", function () {
    if (earlyObserver) {
      earlyObserver.disconnect();
      earlyObserver = null;
    }
    syncControls(root.getAttribute("data-theme") || resolveInitialTheme());
  });

  document.addEventListener("click", function (ev) {
    var target = ev && ev.target;
    if (!target || typeof target.closest !== "function") {
      return;
    }

    var toggle = target.closest("[data-theme-toggle]");
    if (toggle) {
      var current = root.getAttribute("data-theme") || resolveInitialTheme();
      var next = current === "dark" ? "light" : "dark";
      applyTheme(next, true);
      triggerOpticalIconSwap(toggle);
      announceStatus("Switched to " + next + " theme.");
      return;
    }

    var addBtn = target.closest("[data-add-slug]");
    if (addBtn) {
      triggerConfirmPulse(addBtn);
      return;
    }

    var skipLink = target.closest("#skip-to-content");
    if (skipLink) {
      ev.preventDefault();
      var loginView = document.getElementById("login-view");
      var shellMain = document.getElementById("shell-main");
      var destination = loginView && !loginView.classList.contains("hidden") ? loginView : shellMain;
      if (destination && typeof destination.focus === "function") {
        destination.focus();
      }
      return;
    }

    var helpBtn = target.closest("#keyboard-help-btn");
    if (helpBtn) {
      openA11yModal(helpBtn);
      return;
    }

    var closeModalBtn = target.closest("#a11y-modal-close");
    if (closeModalBtn) {
      closeA11yModal(true);
      return;
    }

    var modal = document.getElementById("a11y-modal");
    if (modal && !modal.classList.contains("hidden") && target === modal) {
      closeA11yModal(true);
    }
  });

  function getFocusableIn(container) {
    if (!container) {
      return [];
    }
    var raw = container.querySelectorAll(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    );
    var out = [];
    for (var i = 0; i < raw.length; i++) {
      if (raw[i].getClientRects && raw[i].getClientRects().length > 0) {
        out.push(raw[i]);
      }
    }
    return out;
  }

  function setBackgroundInert(isInert) {
    var ids = ["skip-to-content", "login-view", "app-shell"];
    for (var i = 0; i < ids.length; i++) {
      var el = document.getElementById(ids[i]);
      if (!el) {
        continue;
      }
      if (isInert) {
        el.setAttribute("inert", "");
      } else {
        el.removeAttribute("inert");
      }
    }
  }

  function openA11yModal(trigger) {
    var modal = document.getElementById("a11y-modal");
    if (!modal) {
      return;
    }
    modalTriggerEl = trigger || document.activeElement;
    modal.classList.remove("hidden");
    setBackgroundInert(true);
    var closeBtn = document.getElementById("a11y-modal-close");
    if (closeBtn && typeof closeBtn.focus === "function") {
      closeBtn.focus();
    }
    announceStatus("Opened keyboard shortcuts dialog.");
  }

  function closeA11yModal(restoreFocus) {
    var modal = document.getElementById("a11y-modal");
    if (!modal || modal.classList.contains("hidden")) {
      return;
    }
    modal.classList.add("hidden");
    setBackgroundInert(false);
    if (restoreFocus && modalTriggerEl && modalTriggerEl.isConnected && typeof modalTriggerEl.focus === "function") {
      modalTriggerEl.focus();
    }
    modalTriggerEl = null;
    announceStatus("Closed keyboard shortcuts dialog.");
  }

  document.addEventListener("keydown", function (ev) {
    var modal = document.getElementById("a11y-modal");
    if (!modal || modal.classList.contains("hidden")) {
      return;
    }
    if (ev.key === "Escape") {
      ev.preventDefault();
      closeA11yModal(true);
      return;
    }
    if (ev.key === "Tab") {
      var focusables = getFocusableIn(modal);
      if (focusables.length === 0) {
        ev.preventDefault();
        return;
      }
      var first = focusables[0];
      var last = focusables[focusables.length - 1];
      var inside = modal.contains(document.activeElement);
      if (!inside) {
        ev.preventDefault();
        (ev.shiftKey ? last : first).focus();
      } else if (ev.shiftKey && document.activeElement === first) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && document.activeElement === last) {
        ev.preventDefault();
        first.focus();
      }
    }
  });

  function resetClientState(options) {
    var opts = options && typeof options === "object" ? options : {};
    var allowed = ["automatest_user", "automatest_cart", "automatest_orders"];
    var pendingHydration = [];
    if (opts.storage && typeof opts.storage === "object") {
      for (var p = 0; p < allowed.length; p++) {
        var preKey = allowed[p];
        if (!Object.prototype.hasOwnProperty.call(opts.storage, preKey)) {
          continue;
        }
        var preVal = opts.storage[preKey];
        if (preVal === null || preVal === undefined) {
          pendingHydration.push({ key: preKey, serialized: null });
        } else {
          try {
            var encoded = JSON.stringify(preVal);
            if (typeof encoded !== "string") {
              return { ok: false, error: "Invalid storage value for " + preKey, clearedKeys: [], hydratedKeys: [], authenticated: false, reloadRequired: false };
            }
            pendingHydration.push({ key: preKey, serialized: encoded });
          } catch (serErr) {
            return { ok: false, error: "Failed to serialize " + preKey + ": " + String(serErr), clearedKeys: [], hydratedKeys: [], authenticated: false, reloadRequired: false };
          }
        }
      }
    }

    var clearedKeys = [];
    for (var i = 0; i < RESET_STORAGE_KEYS.length; i++) {
      var key = RESET_STORAGE_KEYS[i];
      try {
        window.localStorage.removeItem(key);
        clearedKeys.push(key);
      } catch (_err) {
        // Ignore storage restrictions
      }
    }
    try {
      window.sessionStorage.removeItem("automatest_lab_session");
    } catch (_err) {
      // Ignore storage restrictions
    }
    if (opts.resetTheme === true) {
      try {
        window.localStorage.removeItem(STORAGE_KEY);
        clearedKeys.push(STORAGE_KEY);
      } catch (_err) {
        // Ignore storage restrictions
      }
      applyTheme(systemTheme(), false);
    }

    closeA11yModal(false);

    var labBanner = document.getElementById("lab-banner");
    var labResetBtn = document.getElementById("lab-reset-btn");
    if (labBanner && !labBanner.classList.contains("hidden") && labResetBtn) {
      labResetBtn.click();
    }
    if (labBanner) {
      labBanner.classList.add("hidden");
    }
    delete root.dataset.labMode;
    delete root.dataset.labState;
    delete root.dataset.labDomGeneration;
    delete root.dataset.labHttpStatus;

    var searchInput = document.getElementById("search-input");
    if (searchInput) {
      searchInput.value = "";
    }
    var categoryFilter = document.getElementById("category-filter");
    if (categoryFilter) {
      categoryFilter.value = "all";
    }
    var fullName = document.getElementById("full-name");
    if (fullName) {
      fullName.value = "Automatest Student";
      delete fullName.dataset.dirty;
    }
    var streetAddress = document.getElementById("street-address");
    if (streetAddress) {
      streetAddress.value = "Sheikh Zayed Tech Park, Building 4";
    }
    var city = document.getElementById("city");
    if (city) {
      city.value = "Giza";
    }
    var country = document.getElementById("country");
    if (country) {
      country.value = "Egypt";
    }

    var clearOrdersBtn = document.getElementById("clear-orders-btn");
    if (clearOrdersBtn) {
      clearOrdersBtn.click();
    }
    var logoutBtn = document.getElementById("logout-btn");
    if (logoutBtn) {
      logoutBtn.click();
    }
    var cartBadge = document.getElementById("cart-badge");
    if (cartBadge) {
      cartBadge.textContent = "0";
    }
    var cartItems = document.getElementById("cart-items");
    if (cartItems) {
      cartItems.innerHTML = "";
    }
    var cartTotal = document.getElementById("cart-total");
    if (cartTotal) {
      cartTotal.textContent = "$0.00";
    }
    var shippingPanel = document.getElementById("shipping-panel");
    if (shippingPanel) {
      shippingPanel.classList.add("hidden");
    }
    var emptyCartMsg = document.getElementById("empty-cart-msg");
    if (emptyCartMsg) {
      emptyCartMsg.classList.remove("hidden");
    }

    var hydratedKeys = [];
    for (var j = 0; j < pendingHydration.length; j++) {
      var item = pendingHydration[j];
      try {
        if (item.serialized === null) {
          window.localStorage.removeItem(item.key);
        } else {
          window.localStorage.setItem(item.key, item.serialized);
          hydratedKeys.push(item.key);
        }
      } catch (storeErr) {
        return {
          ok: false,
          error: "Failed to persist " + item.key + ": " + String(storeErr),
          clearedKeys: clearedKeys,
          hydratedKeys: hydratedKeys,
          authenticated: false,
          reloadRequired: hydratedKeys.length > 0
        };
      }
    }

    var authenticated = false;
    try {
      var rawUser = window.localStorage.getItem("automatest_user");
      if (rawUser) {
        var parsedUser = JSON.parse(rawUser);
        authenticated = Boolean(
          parsedUser &&
          typeof parsedUser === "object" &&
          typeof parsedUser.email === "string" &&
          parsedUser.email.length > 0 &&
          typeof parsedUser.name === "string" &&
          parsedUser.name.length > 0
        );
      }
    } catch (_err) {
      authenticated = false;
    }

    return {
      ok: true,
      clearedKeys: clearedKeys,
      hydratedKeys: hydratedKeys,
      authenticated: authenticated,
      reloadRequired: hydratedKeys.length > 0
    };
  }

  window.__automatestReset = resetClientState;

  if (darkQuery && typeof darkQuery.addEventListener === "function") {
    darkQuery.addEventListener("change", function (ev) {
      if (!readStoredTheme()) {
        applyTheme(ev.matches ? "dark" : "light", false);
      }
    });
  }

  if (typeof window.addEventListener === "function") {
    window.addEventListener("storage", function (ev) {
      if (ev && ev.key === STORAGE_KEY) {
        var next = ev.newValue === "light" || ev.newValue === "dark" ? ev.newValue : systemTheme();
        applyTheme(next, false);
      }
    });
  }
})();
