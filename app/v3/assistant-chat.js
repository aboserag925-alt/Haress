/* مساعد حارس — واجهة الزائر: زرار عائم، ولوحة شات بهوية «ورق المخطوط».
   الإجابة تأتي من /api/assistant/ask (محتوى الموقع وحده، ومعه مصادره). الواجهة لا تصوغ
   ولا تضيف معلومة: تعرض نص الإجابة كما جاء، وروابط المصادر كما جاءت.
   كل اللي هنا مجاني وفي المتصفح: إدخال بالصوت (Web Speech API) وإخراج بالصوت (speechSynthesis)،
   ولو المتصفح ما يدعمهمش يرجع للكتابة بلا أي خطأ ظاهر. */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.HaressAssistantChat = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var ASK_URL = '/api/assistant/ask';
  var FEEDBACK_URL = '/api/assistant/feedback';
  var MAX_QUESTION = 400;

  /* شرائح الأسئلة الجاهزة: أسئلة يسألها الزائر فعلًا، وكل واحدة لها إجابة من مواد الموقع. */
  var SUGGESTIONS = [
    'إيه الجديد في المكتبة؟',
    'فين تسجيل مجلس صحيح مسلم؟',
    'فين درس شرح صحيح البخاري؟',
    'مين الدكتور خالد الحارس؟',
    'إزاي أشترك في حارس؟'
  ];

  var TEXT = {
    open: 'مساعد حارس',
    title: 'مساعد حارس',
    close: 'إغلاق المساعد',
    intro: 'أهلًا بك. أنا مساعد حارس، بجاوب من محتوى الموقع بس: المكتبة والكتب والتسجيلات والدروس ومواعيدها، وطريقة الاشتراك. اسأل سؤالك أو اختار من اللي تحت.',
    placeholder: 'اكتب سؤالك عن المكتبة أو الاشتراك…',
    send: 'إرسال',
    thinking: 'بيدور في المكتبة…',
    note: 'المساعد بيجاوب من محتوى الموقع بس، ومش بيفتي في الأحكام. للفتوى اكتب سؤالك للشيخ.',
    error: 'تعذّر الوصول للمساعد دلوقتي. جرّب تاني بعد لحظة.',
    listen: 'اسمع',
    stop: 'وقف',
    mic: 'اسأل بصوتك',
    micOn: 'بسمعك… اتكلم',
    micOff: 'إدخال بالصوت',
    micUnsupported: 'المتصفح ده مش بيدعم الإدخال بالصوت، اكتب سؤالك.',
    heard: 'سؤالك بالصوت: ',
    sources: 'المصادر',
    bad: 'سيء',
    badThanks: 'شكرًا، وصلنا التقييم.',
    openSubscription: 'افتح صفحة الاشتراك',
    askSheikh: 'اكتب سؤالك للشيخ'
  };

  /* النطاق: الزائر اللي واقف في «المكتبة الشيعية» يسأل في نطاقها وحده، فلا خلط بين القسمين.
     القسم بيشيل خاصية hidden لما بياناته تحمّل حتى لو الزائر في الرئيسية، فالحكم للظهور
     الفعلي (offsetParent) لا للخاصية وحدها. */
  function pickScope(doc) {
    try {
      var section = doc && doc.getElementById ? doc.getElementById('shiaBooksSection') : null;
      if (section && !section.hidden && section.offsetParent !== null) return 'shia';
    } catch (error) { /* بلا DOM يبقى النطاق العام */ }
    return 'site';
  }

  /* داخل تطبيق جوجل بلاي (app-mode.js يضع data-haress-app): أي كلام عن الاشتراك أو الدفع
     ممنوع، فلا تُعرض شريحة الاشتراك ولا يُرسل السؤال لها. */
  function appMode(doc) {
    try {
      return Boolean(doc && doc.documentElement && doc.documentElement.getAttribute('data-haress-app') === 'true');
    } catch (error) { return false; }
  }

  function suggestionsFor(isApp) {
    return isApp ? SUGGESTIONS.filter(function (text) { return text.indexOf('أشترك') < 0; }) : SUGGESTIONS.slice();
  }

  function cleanQuestion(value) {
    return String(value === null || value === undefined ? '' : value).replace(/\s+/g, ' ').trim().slice(0, MAX_QUESTION);
  }

  function retryText(seconds) {
    var value = Math.max(1, Math.round(Number(seconds) || 0));
    if (value < 60) return 'جرّب تاني بعد ' + value + ' ثانية.';
    return 'جرّب تاني بعد ' + Math.round(value / 60) + ' دقيقة.';
  }

  /* صوت عربي إن وُجد: ar-EG أولًا، ثم أي صوت عربي، وإلا صوت المتصفح الافتراضي. */
  function arabicVoice(voices) {
    var list = Array.isArray(voices) ? voices : [];
    var eg = list.filter(function (voice) { return /^ar[-_]eg/i.test(String(voice && voice.lang || '')); });
    if (eg.length) return eg[0];
    var any = list.filter(function (voice) { return /^ar/i.test(String(voice && voice.lang || '')); });
    return any.length ? any[0] : null;
  }

  function sourceLine(source) {
    var title = String(source && source.title || '').trim();
    var kind = String(source && source.kind || '').trim();
    return kind ? kind + ': ' + title : title;
  }

  function safeHref(value) {
    var url = String(value || '').trim();
    if (/^https:\/\//i.test(url) || /^\/[^/\\]/.test(url)) return url;
    return '';
  }

  function init() {
    var doc = root.document;
    if (!doc || doc.getElementById('haressAssistFab')) return;
    /* نسخة قارئ Play: بلا زرار مساعد، فلا تظهر ميزة غير مكتملة داخل التطبيق. */
    if (doc.documentElement.getAttribute('data-haress-reader') === 'true') return;

    var fab = doc.createElement('button');
    fab.type = 'button';
    fab.className = 'haress-assist-fab';
    fab.id = 'haressAssistFab';
    fab.setAttribute('aria-expanded', 'false');
    fab.setAttribute('aria-controls', 'haressAssistPanel');

    var seal = doc.createElement('span');
    seal.className = 'haress-assist-seal';
    seal.setAttribute('aria-hidden', 'true');
    seal.textContent = '✳';
    var label = doc.createElement('span');
    label.className = 'haress-assist-label';
    label.textContent = TEXT.open;
    fab.appendChild(seal);
    fab.appendChild(label);

    var panel = doc.createElement('section');
    panel.className = 'haress-assist-panel';
    panel.id = 'haressAssistPanel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', TEXT.title);
    panel.hidden = true;

    var head = doc.createElement('header');
    head.className = 'haress-assist-head';
    var title = doc.createElement('h2');
    title.id = 'haressAssistTitle';
    title.textContent = TEXT.title;
    var close = doc.createElement('button');
    close.type = 'button';
    close.className = 'haress-assist-close';
    close.setAttribute('aria-label', TEXT.close);
    close.textContent = '×';
    head.appendChild(title);
    head.appendChild(close);

    var log = doc.createElement('div');
    log.className = 'haress-assist-log';
    log.setAttribute('role', 'log');
    log.setAttribute('aria-live', 'polite');
    log.setAttribute('aria-relevant', 'additions text');

    var chips = doc.createElement('div');
    chips.className = 'haress-assist-chips';
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'أسئلة جاهزة');
    suggestionsFor(appMode(doc)).forEach(function (text) {
      var chip = doc.createElement('button');
      chip.type = 'button';
      chip.className = 'haress-assist-chip';
      chip.textContent = text;
      chip.addEventListener('click', function () { send(text); });
      chips.appendChild(chip);
    });

    var form = doc.createElement('form');
    form.className = 'haress-assist-form';
    var mic = doc.createElement('button');
    mic.type = 'button';
    mic.className = 'haress-assist-mic';
    mic.setAttribute('aria-pressed', 'false');
    mic.setAttribute('aria-label', TEXT.mic);
    mic.textContent = '🎙';
    var input = doc.createElement('input');
    input.type = 'text';
    input.className = 'haress-assist-input';
    input.id = 'haressAssistInput';
    input.maxLength = MAX_QUESTION;
    input.autocomplete = 'off';
    input.enterKeyHint = 'send';
    input.placeholder = TEXT.placeholder;
    input.setAttribute('aria-label', TEXT.placeholder);
    var sendButton = doc.createElement('button');
    sendButton.type = 'submit';
    sendButton.className = 'haress-assist-send';
    sendButton.textContent = TEXT.send;
    form.appendChild(mic);
    form.appendChild(input);
    form.appendChild(sendButton);

    var note = doc.createElement('p');
    note.className = 'haress-assist-note';
    note.textContent = TEXT.note;

    panel.appendChild(head);
    panel.appendChild(log);
    panel.appendChild(chips);
    panel.appendChild(form);
    panel.appendChild(note);
    doc.body.appendChild(fab);
    doc.body.appendChild(panel);

    var busy = false;
    var speaking = null;

    function bubble(role, text) {
      var wrap = doc.createElement('div');
      wrap.className = 'haress-assist-msg haress-assist-' + role;
      var body = doc.createElement('p');
      body.className = 'haress-assist-text';
      body.textContent = text;
      wrap.appendChild(body);
      log.appendChild(wrap);
      log.scrollTop = log.scrollHeight;
      return wrap;
    }

    function attachSources(wrap, sources, mode) {
      /* «مش عندي» و«اسأل الشيخ» لهما زرار واحد واضح، فلا يتكرر الرابط مرتين. */
      if (mode === 'notfound' || mode === 'ruling') return;
      var list = (Array.isArray(sources) ? sources : []).filter(function (source) {
        return source && String(source.title || '').trim();
      });
      if (!list.length) return;
      var box = doc.createElement('div');
      box.className = 'haress-assist-sources';
      var caption = doc.createElement('span');
      caption.className = 'haress-assist-sources-title';
      caption.textContent = TEXT.sources;
      box.appendChild(caption);
      var ul = doc.createElement('ul');
      list.forEach(function (source) {
        var href = safeHref(source.url);
        var item = doc.createElement('li');
        if (href) {
          var link = doc.createElement('a');
          link.href = href;
          link.textContent = sourceLine(source);
          if (href.indexOf('http') === 0) { link.target = '_blank'; link.rel = 'noopener noreferrer'; }
          item.appendChild(link);
        } else {
          item.textContent = sourceLine(source);
        }
        ul.appendChild(item);
      });
      box.appendChild(ul);
      wrap.appendChild(box);
    }

    /* خطوة واحدة واضحة: الاشتراك يفتح صفحته، والسؤال بلا إجابة يفتح طريق الشيخ. */
    function attachAction(wrap, mode) {
      var target = mode === 'subscription' ? '/v3/subscription.html'
        : (mode === 'notfound' || mode === 'ruling' ? '/v3/questions' : '');
      if (!target) return;
      var action = doc.createElement('a');
      action.className = 'haress-assist-cta';
      action.href = target;
      action.textContent = mode === 'subscription' ? TEXT.openSubscription : TEXT.askSheikh;
      wrap.appendChild(action);
    }

    /* «سيء»: رقم السطر فقط، بلا أي بيانات عن الزائر، ومرة واحدة لكل جواب. */
    function attachBad(wrap, logId) {
      if (!logId) return;
      var button = doc.createElement('button');
      button.type = 'button';
      button.className = 'haress-assist-bad';
      button.textContent = TEXT.bad;
      button.setAttribute('aria-label', TEXT.bad);
      button.addEventListener('click', function () {
        if (button.disabled) return;
        button.disabled = true;
        button.textContent = TEXT.badThanks;
        root.fetch(FEEDBACK_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: logId })
        }).catch(function () { /* التقييم لا يعطّل الشات */ });
      });
      wrap.appendChild(button);
    }

    function attachSpeak(wrap, text) {
      var synth = root.speechSynthesis;
      if (!synth || typeof root.SpeechSynthesisUtterance !== 'function') return;
      var button = doc.createElement('button');
      button.type = 'button';
      button.className = 'haress-assist-speak';
      button.textContent = TEXT.listen;
      button.setAttribute('aria-label', TEXT.listen);
      button.addEventListener('click', function () {
        if (speaking) { synth.cancel(); speaking = null; }
        if (button.getAttribute('data-state') === 'on') {
          button.setAttribute('data-state', 'off');
          button.textContent = TEXT.listen;
          return;
        }
        var utterance = new root.SpeechSynthesisUtterance(String(text || ''));
        var voice = arabicVoice(synth.getVoices ? synth.getVoices() : []);
        if (voice) utterance.voice = voice;
        utterance.lang = voice && voice.lang ? voice.lang : 'ar-EG';
        utterance.rate = 0.98;
        utterance.onend = function () {
          speaking = null;
          button.setAttribute('data-state', 'off');
          button.textContent = TEXT.listen;
        };
        utterance.onerror = utterance.onend;
        speaking = utterance;
        button.setAttribute('data-state', 'on');
        button.textContent = TEXT.stop;
        synth.speak(utterance);
      });
      wrap.appendChild(button);
    }

    function setBusy(value) {
      busy = value;
      sendButton.disabled = value;
      panel.setAttribute('aria-busy', value ? 'true' : 'false');
    }

    function send(raw) {
      var question = cleanQuestion(raw);
      if (!question || busy) return;
      input.value = '';
      bubble('me', question);
      var pending = bubble('bot', TEXT.thinking);
      pending.classList.add('is-pending');
      setBusy(true);
      root.fetch(ASK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ question: question, scope: pickScope(doc), app: appMode(doc) })
      }).then(function (response) {
        return response.json().then(function (data) { return { ok: response.ok, status: response.status, data: data }; });
      }).then(function (result) {
        pending.remove();
        var data = result.data || {};
        if (!result.ok) {
          var message = data && data.error ? String(data.error) : TEXT.error;
          if (result.status === 429 && data && data.retryAfterSeconds) message += ' ' + retryText(data.retryAfterSeconds);
          bubble('bot', message);
          return;
        }
        var answer = String(data.answer || '').trim() || TEXT.error;
        var wrap = bubble('bot', answer);
        var mode = String(data.mode || '');
        attachSources(wrap, data.sources, mode);
        attachAction(wrap, mode);
        attachBad(wrap, Number(data.logId) || 0);
        attachSpeak(wrap, answer);
        log.scrollTop = log.scrollHeight;
      }).catch(function () {
        pending.remove();
        bubble('bot', TEXT.error);
      }).then(function () {
        setBusy(false);
      });
    }

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      send(input.value);
    });

    /* الإدخال بالصوت: مجاني من المتصفح. غير المدعوم يبقى كتابة، والزرار يختفي بهدوء. */
    var Recognition = root.SpeechRecognition || root.webkitSpeechRecognition;
    if (!Recognition) {
      mic.hidden = true;
    } else {
      var recognition = null;
      mic.addEventListener('click', function () {
        if (recognition) { recognition.stop(); return; }
        try {
          recognition = new Recognition();
        } catch (error) {
          recognition = null;
          mic.hidden = true;
          return;
        }
        recognition.lang = 'ar-EG';
        recognition.interimResults = false;
        recognition.maxAlternatives = 1;
        mic.setAttribute('aria-pressed', 'true');
        mic.classList.add('is-listening');
        mic.setAttribute('aria-label', TEXT.micOn);
        input.placeholder = TEXT.micOn;
        recognition.onresult = function (event) {
          var said = '';
          try { said = event.results[0][0].transcript || ''; } catch (error) { said = ''; }
          if (said) send(said);
        };
        recognition.onerror = function () { /* الميكروفون مرفوض أو الصوت غير واضح: الكتابة تكفي */ };
        recognition.onend = function () {
          recognition = null;
          mic.setAttribute('aria-pressed', 'false');
          mic.classList.remove('is-listening');
          mic.setAttribute('aria-label', TEXT.mic);
          input.placeholder = TEXT.placeholder;
        };
        try { recognition.start(); } catch (error) { recognition = null; }
      });
    }

    function open() {
      if (!panel.hidden) return;
      panel.hidden = false;
      fab.setAttribute('aria-expanded', 'true');
      doc.documentElement.classList.add('haress-assist-open');
      if (!log.childElementCount) bubble('bot', TEXT.intro);
      try { input.focus({ preventScroll: true }); } catch (error) { input.focus(); }
    }

    function shut() {
      if (panel.hidden) return;
      panel.hidden = true;
      fab.setAttribute('aria-expanded', 'false');
      doc.documentElement.classList.remove('haress-assist-open');
      if (root.speechSynthesis && speaking) { root.speechSynthesis.cancel(); speaking = null; }
      try { fab.focus({ preventScroll: true }); } catch (error) { fab.focus(); }
    }

    fab.addEventListener('click', function () { if (panel.hidden) open(); else shut(); });
    close.addEventListener('click', shut);
    doc.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !panel.hidden) shut();
    });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }

  return {
    SUGGESTIONS: SUGGESTIONS,
    TEXT: TEXT,
    ASK_URL: ASK_URL,
    FEEDBACK_URL: FEEDBACK_URL,
    pickScope: pickScope,
    appMode: appMode,
    suggestionsFor: suggestionsFor,
    cleanQuestion: cleanQuestion,
    retryText: retryText,
    arabicVoice: arabicVoice,
    sourceLine: sourceLine,
    safeHref: safeHref,
    init: init
  };
});
