/* ==========================================================
   墨龙诀・初章 官网 · 完整使用教程（手册版）交互
   手风琴 / 搜索过滤 / 当前章节高亮 / 展开收起 / 移动端抽屉
   ========================================================== */
(function initManual() {
  var sidebar = document.getElementById("manualSidebar");
  if (!sidebar) return;

  var toggleButtons = Array.prototype.slice.call(sidebar.querySelectorAll(".manual-group__toggle"));
  var navLinks = Array.prototype.slice.call(sidebar.querySelectorAll(".manual-nav a[href^='#']"));
  var searchInput = document.getElementById("manualSearch");
  var searchButton = document.getElementById("manualSearchGo");
  var emptyHint = document.getElementById("manualNavEmpty");
  var mobileToggle = document.getElementById("manualMobileToggle");
  var closeSidebar = document.getElementById("manualSidebarClose");

  /* ---------- 手风琴 ---------- */
  toggleButtons.forEach(function (button) {
    button.addEventListener("click", function () {
      var open = button.getAttribute("aria-expanded") === "true";
      button.setAttribute("aria-expanded", open ? "false" : "true");
      var panel = button.nextElementSibling;
      if (panel && panel.classList.contains("manual-group__panel")) {
        panel.classList.toggle("is-open", !open);
      }
    });
  });

  function setAll(open) {
    toggleButtons.forEach(function (button) {
      button.setAttribute("aria-expanded", open ? "true" : "false");
      var panel = button.nextElementSibling;
      if (panel && panel.classList.contains("manual-group__panel")) {
        panel.classList.toggle("is-open", open);
      }
    });
  }
  document.getElementById("manualExpandAll")?.addEventListener("click", function () { setAll(true); });
  document.getElementById("manualCollapseAll")?.addEventListener("click", function () { setAll(false); });
  document.getElementById("manualPrint")?.addEventListener("click", function () { window.print(); });

  /* ---------- 移动端抽屉 ---------- */
  function openDrawer() { sidebar.classList.add("is-open"); }
  function closeDrawer() { sidebar.classList.remove("is-open"); }
  mobileToggle?.addEventListener("click", openDrawer);
  closeSidebar?.addEventListener("click", closeDrawer);
  sidebar.addEventListener("click", function (event) {
    if (event.target.closest(".manual-nav a") && window.innerWidth <= 900) closeDrawer();
  });

  /* ---------- 搜索：只过滤导航，回车跳到第一个命中 ---------- */
  function normalize(text) {
    return (text || "").toLowerCase().replace(/\s+/g, "");
  }
  function filterNav() {
    var query = normalize(searchInput.value);
    var visible = 0;
    navLinks.forEach(function (link) {
      var haystack = normalize(link.textContent + " " + (link.dataset.keywords || ""));
      var hit = !query || haystack.indexOf(query) >= 0;
      link.classList.toggle("is-hidden", !hit);
      if (hit) visible++;
    });
    if (emptyHint) emptyHint.classList.toggle("is-visible", visible === 0 && !!query);
    // 命中的项所在分组自动展开
    if (query) {
      navLinks.forEach(function (link) {
        if (link.classList.contains("is-hidden")) return;
        var panel = link.closest(".manual-group__panel");
        var button = panel && panel.previousElementSibling;
        if (button && button.classList.contains("manual-group__toggle") && button.getAttribute("aria-expanded") !== "true") {
          button.setAttribute("aria-expanded", "true");
          panel.classList.add("is-open");
        }
      });
    }
    return navLinks.filter(function (link) { return !link.classList.contains("is-hidden"); });
  }
  searchInput?.addEventListener("input", filterNav);
  searchButton?.addEventListener("click", function () {
    var hits = filterNav();
    if (hits.length) {
      hits[0].scrollIntoView({ block: "center" });
      hits[0].focus();
    }
  });
  searchInput?.addEventListener("keydown", function (event) {
    if (event.key === "Enter") { event.preventDefault(); searchButton.click(); }
  });

  /* ---------- 当前章节高亮 ---------- */
  var chapters = Array.prototype.slice.call(document.querySelectorAll(".manual-chapter[id], .manual-part[id]"));
  function markActive() {
    var current = "";
    var line = window.scrollY + 150;
    chapters.forEach(function (chapter) {
      if (chapter.offsetTop <= line) current = chapter.id;
    });
    navLinks.forEach(function (link) {
      link.classList.toggle("is-active", link.getAttribute("href") === "#" + current);
    });
  }
  window.addEventListener("scroll", markActive, { passive: true });
  markActive();

  /* ---------- 锚点跳转后确保父分组展开 ---------- */
  window.addEventListener("hashchange", function () {
    var link = navLinks.find(function (a) { return a.getAttribute("href") === location.hash; });
    if (!link) return;
    var panel = link.closest(".manual-group__panel");
    var button = panel && panel.previousElementSibling;
    if (button && button.getAttribute("aria-expanded") !== "true") {
      button.setAttribute("aria-expanded", "true");
      panel.classList.add("is-open");
    }
  });
})();
