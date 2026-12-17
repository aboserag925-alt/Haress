(function () {
  'use strict';
  /* «سؤال اليوم»: سؤال واحد معتمد من بنك الأسئلة، بجوابه ومصدره من مكتبة الموقع.
     الجواب مخفي حتى يضغط الزائر، ولا يُعرض سؤال لم يعتمده المشرف من اللوحة. */
  var host = document.getElementById('dailyQuestion');
  if (!host) return;

  var heading = document.getElementById('dailyQuestionHeading');
  var text = document.getElementById('dailyQuestionText');
  var answer = document.getElementById('dailyQuestionAnswer');
  var reveal = document.getElementById('dailyQuestionReveal');
  var source = document.getElementById('dailyQuestionSource');
  var label = document.getElementById('dailyQuestionCategory');
  var categoryNames = {
    creed: 'عقيدة', worship: 'عبادات', hadith: 'حديث',
    manners: 'أخلاق', family: 'أسرة', quran: 'قرآن'
  };

  function show(item) {
    if (!item || !item.question || !item.answer) return;
    label.textContent = 'سؤال اليوم' + (categoryNames[item.category] ? ' · ' + categoryNames[item.category] : '');
    heading.textContent = item.question;
    text.textContent = '';
    answer.textContent = item.answer;
    answer.hidden = true;
    reveal.hidden = false;
    reveal.disabled = false;
    reveal.textContent = 'اعرض الجواب';
    if (item.sourceUrl) {
      source.href = item.sourceUrl;
      source.hidden = false;
      source.textContent = item.sourceLabel ? 'المصدر: ' + item.sourceLabel : 'المصدر في المكتبة';
    } else {
      source.hidden = true;
      source.removeAttribute('href');
      source.textContent = item.sourceLabel || 'المصدر';
    }
    host.hidden = false;
  }

  reveal.addEventListener('click', function () {
    answer.hidden = !answer.hidden;
    reveal.textContent = answer.hidden ? 'اعرض الجواب' : 'أخفِ الجواب';
  });

  fetch('/api/daily-question', { headers: { Accept: 'application/json' } })
    .then(function (response) { return response && response.ok ? response.json() : null; })
    .then(function (data) { if (data && data.item) show(data.item); })
    .catch(function () { /* لا سؤال اليوم: يبقى القسم مخفيًا */ });
})();
