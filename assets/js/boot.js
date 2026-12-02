/* Runs before first paint: sets the page language from ?lang= (no flash).
   Kept as a file (not inline) so the Content-Security-Policy can forbid inline scripts. */
(function () {
  var h = document.documentElement, l = new URLSearchParams(location.search).get("lang");
  h.dataset.lang = l === "mr" ? "mr" : "en"; // default "en" – keep in sync with DEFAULT_LANG in lib/i18n.js
  h.lang = h.dataset.lang;
  h.classList.add("js");
  // Old links such as /about.html still open; show the short address (/about) instead.
  var p = location.pathname, s = p.replace(/\/index\.html$/, "/").replace(/\.html$/, "");
  if (s !== p && location.hostname !== "localhost") history.replaceState(null, "", s + location.search + location.hash);
})();
