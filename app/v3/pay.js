/* صفحة الدفع: تختار الخطة، تنتقل إلى Paymob، ثم تعود إلى صفحة النتيجة.
   لا شيء هنا يقرر أن الاشتراك صار فعّالًا: الصفحة تسأل الخادم (/api/pay/paymob/status)،
   والخادم وحده يعرف ما وصل من Paymob. */
(function () {
  'use strict';
  var apiBase = String(window.AHL_API_BASE_URL || '').replace(/\/+$/, '');
  var REF_KEY = 'haress-pay-ref';
  var PLAN_KEY = 'haress-pay-plan';
  var POLL_TRIES = 8;
  var POLL_DELAY = 2500;
  var state = { plans: null, busy: false };

  function api(path) { return apiBase + path; }
  function el(id) { return document.getElementById(id); }
  function text(node, value) { if (node) node.textContent = value == null ? '' : String(value); }
  function show(node, visible) { if (node) node.hidden = !visible; }

  function status(message, error) {
    var node = el('payStatus');
    if (!node) return;
    node.textContent = message || '';
    node.hidden = !message;
    node.classList.toggle('error', !!error);
  }

  function store(key, value) {
    try { window.sessionStorage.setItem(key, value); } catch (error) { /* التخزين محجوب */ }
  }
  function read(key) {
    try { return window.sessionStorage.getItem(key) || ''; } catch (error) { return ''; }
  }
  function forget(key) {
    try { window.sessionStorage.removeItem(key); } catch (error) { /* لا شيء */ }
  }

  function token() {
    if (!window.ahlAuth || typeof window.ahlAuth.getAccessToken !== 'function') return Promise.resolve(null);
    try {
      return Promise.resolve(window.ahlAuth.getAccessToken()).catch(function () { return null; });
    } catch (error) { return Promise.resolve(null); }
  }

  function request(path, options) {
    var opts = options || {};
    return token().then(function (value) {
      var headers = { Accept: 'application/json' };
      if (opts.body) headers['Content-Type'] = 'application/json';
      if (value) headers.Authorization = 'Bearer ' + value;
      var init = { method: opts.method || 'GET', headers: headers, credentials: 'omit' };
      if (opts.body) init.body = JSON.stringify(opts.body);
      return fetch(api(path), init).then(function (response) {
        return response.json().catch(function () { return null; }).then(function (body) {
          return { status: response.status, body: body };
        });
      });
    });
  }

  var CURRENCY_LABEL = { EGP: 'ج.م', USD: 'دولار', SAR: 'ريال', AED: 'درهم' };

  function money(amount, currency) {
    var value = Number(amount);
    if (!isFinite(value) || value <= 0) return '';
    var code = String(currency || '').toUpperCase();
    return value.toLocaleString('ar-EG') + ' ' + (CURRENCY_LABEL[code] || code);
  }

  function planCard(plan) {
    var card = document.createElement('div');
    card.className = 'plan';
    var title = document.createElement('h2');
    title.textContent = plan.label || plan.id;
    var price = document.createElement('p');
    price.className = 'plan-price';
    price.textContent = money(plan.amount, plan.currency);
    var meta = document.createElement('p');
    meta.className = 'plan-meta';
    meta.textContent = plan.days === 365 ? 'سنة كاملة، بلا تجديد تلقائي' : 'ثلاثون يومًا، بلا تجديد تلقائي';
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'plan-cta';
    button.textContent = 'ادفع الآن';
    button.addEventListener('click', function () { start(plan, button); });
    card.appendChild(title);
    card.appendChild(price);
    card.appendChild(meta);
    card.appendChild(button);
    return card;
  }

  function renderPlans(payload) {
    var list = el('payPlans');
    var choose = el('payChoose');
    if (!list || !choose) return;
    list.textContent = '';
    var plans = ((payload && payload.plans) || []).filter(function (plan) { return Number(plan.amount) > 0; });
    if (!payload || !payload.enabled || !plans.length) {
      show(choose, false);
      var reason = payload && payload.reason === 'pricing_unconfirmed'
        ? 'سعر الدفع الإلكتروني لم يُعتمد بعد، والاشتراك الآن يُفعّل يدويًا من الإدارة.'
        : 'الدفع الإلكتروني غير مفعّل بعد، والاشتراك الآن يُفعّل يدويًا من الإدارة.';
      status(reason, true);
      return;
    }
    plans.forEach(function (plan) { list.appendChild(planCard(plan)); });
    show(choose, true);
    status('');
  }

  function loadPlans() {
    return request('/api/pay/paymob/plans').then(function (result) {
      renderPlans(result.status === 200 ? result.body : null);
    }).catch(function () {
      show(el('payChoose'), false);
      status('تعذر تحميل خطط الاشتراك الآن. يمكنك طلب الاشتراك على تيليجرام.', true);
    });
  }

  function start(plan, button) {
    if (state.busy) return;
    state.busy = true;
    if (button) button.disabled = true;
    status('جارٍ تحضير صفحة الدفع…');
    request('/api/pay/paymob/checkout', { method: 'POST', body: { plan: plan.id } }).then(function (result) {
      state.busy = false;
      if (button) button.disabled = false;
      if (result.status === 401) {
        store(PLAN_KEY, plan.id);
        status('سجّل الدخول أولًا ثم أعد المحاولة. حسابك هو الذي يُفتح له القسم.', true);
        return;
      }
      var body = result.body || {};
      var target = String(body.redirect_url || '');
      if (result.status === 200 && /^https:\/\/[a-z0-9.-]*paymob\.com\//i.test(target)) {
        store(REF_KEY, body.reference || '');
        forget(PLAN_KEY);
        window.location.href = target;
        return;
      }
      status(body.error || 'تعذر بدء الدفع الآن. حاول بعد قليل أو اطلب الاشتراك على تيليجرام.', true);
    }).catch(function () {
      state.busy = false;
      if (button) button.disabled = false;
      status('تعذر الاتصال بالخادم. حاول بعد قليل.', true);
    });
  }

  function resultView(title, body, meta) {
    show(el('payChoose'), false);
    show(el('payResult'), true);
    text(el('payResultTitle'), title);
    text(el('payResultBody'), body);
    show(el('payResultMeta'), !!meta);
    text(el('payResultMeta'), meta || '');
  }

  function describeStatus(order) {
    if (!order) return null;
    if (order.status === 'paid') {
      var until = order.period_end ? String(order.period_end).slice(0, 10) : '';
      return {
        title: 'تم تفعيل اشتراكك',
        body: until ? 'اشتراكك سارٍ حتى ' + until + '.' : 'اشتراكك سارٍ الآن.',
        meta: 'الخطة: ' + (order.plan === 'yearly' ? 'سنوي' : 'شهري') + ' — المبلغ: ' + money(order.amount, order.currency)
      };
    }
    if (order.status === 'failed') {
      return {
        title: 'لم تكتمل الدفعة',
        body: 'لم يوافق مُصدر البطاقة على العملية أو لم تكتمل. لم يُفعّل اشتراك، ويمكنك المحاولة مرة أخرى.',
        meta: ''
      };
    }
    if (order.status === 'refunded') {
      return { title: 'أُعيد المبلغ', body: 'سُجّل استرجاع لهذه الدفعة، وأُوقف الاشتراك المرتبط بها.', meta: '' };
    }
    return null;
  }

  function poll(ref, attempt) {
    return request('/api/pay/paymob/status?ref=' + encodeURIComponent(ref)).then(function (result) {
      var order = result.status === 200 ? result.body : null;
      var described = describeStatus(order);
      if (described) {
        resultView(described.title, described.body, described.meta);
        if (order && order.status === 'paid') forget(REF_KEY);
        return;
      }
      if (attempt + 1 >= POLL_TRIES) {
        resultView(
          'التأكيد لم يصل بعد',
          'لم يصل تأكيد الدفع إلى الموقع حتى الآن. إن خُصم المبلغ فسيُفتح القسم تلقائيًا عند وصول التأكيد، ويمكنك مراجعة قسم المشتركين بعد قليل.',
          ''
        );
        return;
      }
      return new Promise(function (resolve) { setTimeout(resolve, POLL_DELAY); }).then(function () {
        return poll(ref, attempt + 1);
      });
    }).catch(function () {
      resultView('تعذر قراءة حالة الطلب', 'حاول تحديث الصفحة بعد قليل، أو راجع قسم المشتركين.', '');
    });
  }

  function resultMode(params) {
    var success = params.get('success') === 'true';
    var ref = read(REF_KEY);
    if (success) {
      resultView('تم استلام الدفعة', 'جارٍ تفعيل الاشتراك على حسابك…', '');
    } else {
      resultView(
        'لم تكتمل الدفعة',
        'لم يصل إلينا تأكيد بالدفع. إن خُصم المبلغ فسيظهر التفعيل بعد وصول التأكيد.',
        ''
      );
      show(el('payResultRetry'), true);
    }
    if (!ref) {
      text(el('payResultMeta'), 'لم نجد مرجع العملية على هذا الجهاز. افتح قسم المشتركين لمعرفة حالة اشتراكك.');
      show(el('payResultMeta'), true);
      return Promise.resolve();
    }
    return poll(ref, 0);
  }

  function init() {
    var params = new URLSearchParams(window.location.search);
    var isResult = params.has('success') || params.has('id') || params.has('order') || params.has('txn_response_code');
    if (isResult) { resultMode(params); return; }
    loadPlans();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();

  window.HaressPay = { start: start, loadPlans: loadPlans };
})();
