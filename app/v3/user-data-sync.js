/* The account's synced settings row, kept deliberately small.
 *
 * The row holds only the two prayer-time preferences. Dhikr counters stay on the
 * device (renderAdhkar in v3-runtime.js reads and writes them in localStorage):
 * they are a daily record of worship, so they are never uploaded and never read
 * back from the server.
 *
 * settingsFrom() also covers the older rows that still carry a `dhikr` object:
 * it is ignored there, so a row written by an earlier version is never restored
 * into the page and never written back.
 */
(function () {
  'use strict';
  var METHODS = ['auto', 'egypt', 'umm', 'mwl'];
  var MADHABS = ['shafi', 'hanafi'];

  function payload(calculationMethod, asrMadhab) {
    return {
      version: 1,
      calculationMethod: METHODS.indexOf(calculationMethod) >= 0 ? calculationMethod : 'auto',
      asrMadhab: MADHABS.indexOf(asrMadhab) >= 0 ? asrMadhab : 'shafi'
    };
  }

  function settingsFrom(remote) {
    var data = remote && remote.data && typeof remote.data === 'object' && !Array.isArray(remote.data)
      ? remote.data : {};
    var out = {};
    if (METHODS.indexOf(data.calculationMethod) >= 0) out.calculationMethod = data.calculationMethod;
    if (MADHABS.indexOf(data.asrMadhab) >= 0) out.asrMadhab = data.asrMadhab;
    return out;
  }

  window.ahlUserData = { payload: payload, settingsFrom: settingsFrom };
})();
