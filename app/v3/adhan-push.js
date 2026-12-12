/* تنبيه الأذان — إشعار يوصل الزائر والموقع مقفول.
   يستخدم OneSignal الموجود أصلًا في push.js (نفس الإذن ونفس الاشتراك)، ويبعت للخادم
   معرّف الاشتراك ومكان الزائر المقرَّب فقط. الإيقاف يمسح الاشتراك من الخادم فورًا.
   إشعار الويب يرنّ بنغمة الجهاز؛ صوت الأذان نفسه يشغّله adhan-audio.js من الصفحة. */
(function (root) {
  'use strict';

  var FLAG = 'ahl-athar-adhan-push';
  var OFF_LABEL = 'وصّلني تنبيه الأذان حتى والموقع مقفول';
  var ON_LABEL = 'تنبيه الأذان مفعّل · إيقافه';
  var IOS_NOTE = 'على آيفون يشتغل التنبيه بعد إضافة الموقع إلى الشاشة الرئيسية.';
  var IDLE_STATUS = 'يصلك إشعار وقت كل صلاة على هذا الجهاز، حتى والموقع مقفول. ' + IOS_NOTE;
  var ON_STATUS = 'تنبيه الأذان مفعّل. تقدر توقفه في أي وقت من هنا.';

  function $(id) { return document.getElementById(id); }
  function read(key) { try { return root.localStorage.getItem(key); } catch (e) { return null; } }
  function write(key, value) { try { root.localStorage.setItem(key, value); return true; } catch (e) { return false; } }
  function erase(key) { try { root.localStorage.removeItem(key); } catch (e) {} }

  function round(value) { return Math.round(Number(value) * 100) / 100; }

  /* نفس إعدادات المواقيت المحفوظة على الجهاز (v3-runtime.js): لا نسأل الزائر أي شيء جديد. */
  function settings() {
    var lat = Number(read('ahl-athar-latitude'));
    var lon = Number(read('ahl-athar-longitude'));
    if (read('ahl-athar-latitude') === null || read('ahl-athar-longitude') === null) return null;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    var timezone = 'UTC';
    try { timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch (e) { timezone = 'UTC'; }
    var method = read('ahl-athar-calculation-method');
    var madhab = read('ahl-athar-asr-madhab');
    return {
      latitude: round(lat),
      longitude: round(lon),
      timezone: timezone,
      method: ['egypt', 'umm', 'mwl'].indexOf(method) >= 0 ? method : 'auto',
      madhab: madhab === 'hanafi' ? 'hanafi' : 'shafi'
    };
  }

  function buildPayload(subscriptionId, place) {
    return {
      subscriptionId: subscriptionId,
      latitude: place.latitude,
      longitude: place.longitude,
      timezone: place.timezone,
      method: place.method,
      madhab: place.madhab
    };
  }

  async function post(path, payload) {
    var response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(payload)
    });
    var result = null;
    try { result = await response.json(); } catch (e) { result = null; }
    if (!response.ok) throw new Error((result && result.error) || 'تعذر تحديث تنبيه الأذان.');
    return result || {};
  }

  function pushHelper() {
    var helper = root.ahlPush;
    return helper && typeof helper.subscribe === 'function' ? helper : null;
  }

  function isOn() { return read(FLAG) === '1'; }

  function paint() {
    var button = $('adhanPushToggle');
    var status = $('adhanPushStatus');
    var offAll = $('adhanPushOffAll');
    var on = isOn();
    if (button) {
      button.textContent = on ? ON_LABEL : OFF_LABEL;
      button.setAttribute('aria-pressed', String(on));
    }
    if (offAll) offAll.hidden = !on;
    if (status && !status.getAttribute('data-busy')) {
      status.textContent = on ? ON_STATUS : IDLE_STATUS;
      status.classList.remove('is-error');
    }
  }

  function say(message, isError) {
    var status = $('adhanPushStatus');
    if (!status) return;
    status.setAttribute('data-busy', '');
    status.textContent = message;
    status.classList.toggle('is-error', Boolean(isError));
  }

  function settle() {
    var status = $('adhanPushStatus');
    if (status) status.removeAttribute('data-busy');
  }

  /* معرّف الاشتراك بيظهر بعد ما المتصفح يسجّل نفسه؛ نسأل عنه كذا مرة قبل ما نستسلم. */
  async function subscriptionId(helper) {
    for (var attempt = 0; attempt < 10; attempt += 1) {
      if (typeof helper.subscriptionId === 'function') {
        var id = await helper.subscriptionId();
        if (id) return id;
      }
      await new Promise(function (resolve) { setTimeout(resolve, 400); });
    }
    return '';
  }

  async function register(place, helper) {
    var id = await subscriptionId(helper);
    if (!id) throw new Error('لم يصل معرّف الاشتراك من المتصفح. جرّب تحديث الصفحة.');
    await post('/api/adhan/subscribe', buildPayload(id, place));
    return id;
  }

  async function enable() {
    var helper = pushHelper();
    if (!helper) { say('تنبيه الأذان غير متاح في هذا المتصفح.', true); return; }
    var place = settings();
    if (!place) {
      say('حدّد موقعك أولًا من إعدادات المواقيت (أو زر «تحديد موقعي»)، وبعدها فعّل التنبيه.', true);
      return;
    }
    say('جارٍ تفعيل التنبيه…');
    try {
      var granted = await helper.subscribe();
      if (!granted) {
        say('المتصفح لم يسمح بالإشعارات. فعّلها من إعدادات الموقع في المتصفح ثم حاول مرة أخرى.', true);
        return;
      }
      await register(place, helper);
      write(FLAG, '1');
      settle(); paint();
    } catch (error) {
      settle();
      say(error && error.message ? error.message : 'تعذر تفعيل التنبيه. حاول مرة أخرى.', true);
    }
  }

  async function disable() {
    var helper = pushHelper();
    say('جارٍ إيقاف التنبيه…');
    try {
      if (helper && typeof helper.subscriptionId === 'function') {
        var id = await helper.subscriptionId();
        if (id) await post('/api/adhan/unsubscribe', { subscriptionId: id });
      }
    } catch (error) {
      /* الإيقاف لا يعلق أبدًا: علامة الجهاز تُمسح، والخادم يعتبرها منتهية بعد أسبوع بلا تسجيل. */
    }
    erase(FLAG);
    settle(); paint();
  }

  /* «إيقاف كل التنبيهات»: يوقف تنبيه الأذان، ويوقف اشتراك OneSignal نفسه (الدروس والبث أيضًا). */
  async function disableAll() {
    var helper = pushHelper();
    await disable();
    try { if (helper && typeof helper.optOut === 'function') await helper.optOut(); } catch (error) {}
    say('تم إيقاف كل التنبيهات على هذا الجهاز.');
  }

  /* الاشتراك المحفوظ يُحدَّث في كل زيارة: مكان الزائر قد يتغيّر، والخادم يبني عليه وقت التنبيه. */
  async function refresh() {
    if (!isOn()) return;
    var helper = pushHelper();
    if (!helper) return;
    var place = settings();
    if (!place) return;
    try { await register(place, helper); } catch (error) { /* التسجيل التالي في الزيارة القادمة */ }
  }

  function init() {
    var button = $('adhanPushToggle');
    if (!button) return;
    if (!pushHelper() || !(root.Notification && 'serviceWorker' in root.navigator)) {
      button.hidden = true;
      var status = $('adhanPushStatus');
      if (status) status.textContent = 'المتصفح ده ما بيدعمش إشعارات الويب.';
      return;
    }
    button.addEventListener('click', function () { if (isOn()) disable(); else enable(); });
    var offAll = $('adhanPushOffAll');
    if (offAll) offAll.addEventListener('click', disableAll);
    paint();
    refresh();
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
  }
  root.ahlAdhanPush = { enable: enable, disable: disable, disableAll: disableAll, refresh: refresh, settings: settings, buildPayload: buildPayload, isOn: isOn };
  if (typeof module !== 'undefined') {
    module.exports = { settings: settings, buildPayload: buildPayload, isOn: isOn };
  }
})(typeof window !== 'undefined' ? window : globalThis);
