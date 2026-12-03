(function () {
  'use strict';
  var panel = document.getElementById('libraryPlayer');
  if (!panel) return;
  var audio = null, source = null, context = null, filters = [], gain = null, timer = null, armed = false;
  var preset = document.getElementById('v4AudioPreset');
  var level = document.getElementById('v4AudioLevel');
  var sleep = document.getElementById('v4SleepTimer');
  var status = document.getElementById('v4AudioStatus');
  var current = null;
  function message(value) { if (status) status.textContent = value; }
  function stopTimer() {
    if (timer) clearTimeout(timer);
    timer = null;
  }
  function resetGraph() {
    if (audio && audio !== current && source) { try { source.disconnect(); } catch (_) {} source = null; }
    audio = null;
    if (current && current.isConnected && current.tagName === 'AUDIO') audio = current;
  }
  function connectAudio(element) {
    if (!armed || !window.AudioContext && !window.webkitAudioContext || !element) return false;
    if (!context) context = new (window.AudioContext || window.webkitAudioContext)();
    if (current !== element) {
      if (source) { try { source.disconnect(); } catch (_) {} }
      current = element;
      source = context.createMediaElementSource(element);
      filters = [130, 2800].map(function (freq, index) {
        var f = context.createBiquadFilter();
        f.type = index ? 'peaking' : 'highpass';
        f.frequency.value = freq;
        if (index) f.Q.value = 1;
        return f;
      });
      gain = context.createGain();
      source.connect(filters[0]); filters[0].connect(filters[1]); filters[1].connect(gain); gain.connect(context.destination);
    }
    context.resume().catch(function () {});
    return true;
  }
  function update() {
    var element = panel.querySelector('#libraryPlayerMedia audio');
    if (!element) { message('تحسين الصوت متاح عند تشغيل مادة صوتية.'); return; }
    if (element.currentSrc && new URL(element.currentSrc, location.href).origin !== location.origin) { message('تحسين الصوت غير متاح للمصادر الخارجية حاليًا.'); preset.value = 'original'; return; }
    var mode = preset.value;
    if (mode === 'original' && !armed) { message('الوضع الأصلي: دون معالجة.'); return; }
    try {
      armed = true;
      if (!connectAudio(element)) { message('المتصفح لا يدعم تحسين الصوت.'); preset.value = 'original'; return; }
      filters[0].frequency.value = mode === 'speech' ? 110 : mode === 'balanced' ? 65 : 10;
      filters[1].gain.value = mode === 'speech' ? 3 : mode === 'balanced' ? 1 : 0;
      gain.gain.value = mode === 'original' ? 1 : mode === 'speech' ? Number(level.value) : Math.min(Number(level.value), 1.15);
      message(mode === 'original' ? 'صوت التسجيل الأصلي (دون تعزيز).' : 'التحسين نشط. يعتمد الوضوح على جودة التسجيل الأصلي.');
    } catch (_) {
      preset.value = 'original';
      message('لا يمكن تطبيق المعالجة على هذا المصدر. جرّب الصوت الأصلي.');
    }
  }
  preset.addEventListener('change', update);
  level.addEventListener('input', update);
  sleep.addEventListener('change', function () {
    stopTimer();
    var minutes = Number(sleep.value);
    if (!minutes) { message('مؤقت النوم متوقف.'); return; }
    timer = setTimeout(function () {
      var media = panel.querySelector('#libraryPlayerMedia audio, #libraryPlayerMedia video');
      if (media) media.pause();
      sleep.value = '0'; timer = null;
      message('انتهى مؤقت النوم، وتم إيقاف التشغيل.');
    }, minutes * 60000);
    message('سيُوقف التشغيل بعد ' + minutes + ' دقيقة.');
  });
  document.getElementById('libraryPlayerClose').addEventListener('click', function () {
    stopTimer(); sleep.value = '0';
  });
  var host = document.getElementById('libraryPlayerMedia');
  new MutationObserver(function () {
    var media = host.querySelector('audio, video');
    if (media !== current) {
      if (media && media.tagName === 'AUDIO' && preset.value !== 'original') {
        message('اضغط اختيار تحسين الصوت لتفعيله للتسجيل الحالي.');
      } else if (!media) { stopTimer(); sleep.value = '0'; }
    }
  }).observe(host, {childList: true});
  window.addEventListener('pagehide', stopTimer);
})();
