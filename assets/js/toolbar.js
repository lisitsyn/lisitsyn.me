/* Close the toolbar's help menu (a <details> dropdown) on a click outside it
 * or on Escape, like OpenTTD's dropdown menus. */
(function () {
  "use strict";
  var menu = document.getElementById("help-menu");
  if (!menu) return;
  document.addEventListener("click", function (e) {
    if (menu.open && !menu.contains(e.target)) menu.open = false;
  });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape" || !menu.open) return;
    menu.open = false;
    menu.querySelector("summary").focus();
  });
})();
