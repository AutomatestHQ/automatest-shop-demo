(function () {
  "use strict";

  var STORAGE_KEY = "automatest_theme";
  var LIGHT_LOCKUP = "/automatest-lockup-light.svg";
  var DARK_LOCKUP = "/automatest-lockup-dark.svg";
  var CONFIRM_PULSE_MS = 220;
  var OPTICAL_SWAP_MS = 180;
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
    }
  });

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
