(function () {
  "use strict";

  var STORAGE_KEY = "automatest_theme";
  var root = document.documentElement;
  var darkQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)")
      : null;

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

  function syncControls(theme) {
    var isDark = theme === "dark";
    var toggles = document.querySelectorAll("[data-theme-toggle]");
    for (var i = 0; i < toggles.length; i++) {
      toggles[i].setAttribute("aria-pressed", isDark ? "true" : "false");
    }

    var lightLockups = document.querySelectorAll(".brand-lockup-light");
    for (var j = 0; j < lightLockups.length; j++) {
      if (isDark) {
        lightLockups[j].setAttribute("aria-hidden", "true");
        lightLockups[j].setAttribute("alt", "");
      } else {
        lightLockups[j].removeAttribute("aria-hidden");
        lightLockups[j].setAttribute("alt", "Automatest");
      }
    }

    var darkLockups = document.querySelectorAll(".brand-lockup-dark");
    for (var k = 0; k < darkLockups.length; k++) {
      if (isDark) {
        darkLockups[k].removeAttribute("aria-hidden");
        darkLockups[k].setAttribute("alt", "Automatest");
      } else {
        darkLockups[k].setAttribute("aria-hidden", "true");
        darkLockups[k].setAttribute("alt", "");
      }
    }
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

  document.addEventListener("DOMContentLoaded", function () {
    syncControls(root.getAttribute("data-theme") || resolveInitialTheme());
  });

  document.addEventListener("click", function (ev) {
    var target = ev && ev.target;
    if (!target || typeof target.closest !== "function") {
      return;
    }
    var toggle = target.closest("[data-theme-toggle]");
    if (!toggle) {
      return;
    }
    var current = root.getAttribute("data-theme") || resolveInitialTheme();
    var next = current === "dark" ? "light" : "dark";
    applyTheme(next, true);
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
