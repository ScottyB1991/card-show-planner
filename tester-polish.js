/* THE CARD MAP — tester feedback: optional dark mode.
   Manual location lookup now lives exclusively in app.js / location-lookup.js. */
(() => {
  "use strict";
  const THEME_KEY = "tcm_theme";

  function setTheme(theme) {
    const dark = theme === "dark";
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem(THEME_KEY, dark ? "dark" : "light");

    const btn = document.getElementById("themeToggleBtn");
    if (btn) {
      btn.textContent = dark ? "☀️ Light" : "🌙 Dark";
      btn.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
    }

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", dark ? "#0d0e12" : "#f7f7fb");
  }

  function initTheme() {
    const saved = localStorage.getItem(THEME_KEY);
    setTheme(saved === "dark" ? "dark" : "light");
    const btn = document.getElementById("themeToggleBtn");
    if (btn) {
      btn.addEventListener("click", () => {
        const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        setTheme(next);
      });
    }
  }

  initTheme();
})();
