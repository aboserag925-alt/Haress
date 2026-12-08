(function () {
  'use strict';
  var loaded = false;
  window.addEventListener('haress-v3:navigate', function (e) {
    if ((e.detail === 'archive' || e.detail === 'rebuttals') && !loaded && window.HaressV3Archive) { loaded = true; window.HaressV3Archive.load(); }
  });
})();
