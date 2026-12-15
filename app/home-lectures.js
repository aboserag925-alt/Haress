/* Extracted from index.html so the page needs no inline script (CSP without unsafe-inline). */
(function(){
  var base=typeof window.AHL_API_BASE_URL==='string'?window.AHL_API_BASE_URL.replace(/\\/+$/,''):'';
  var schedule=document.getElementById('scheduleRows'), archive=document.getElementById('lectureArchive'), broadcast=document.getElementById('broadcastNotice');
  function link(text,url){var a=document.createElement('a');a.className='btn line';a.textContent=text;a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;}
  fetch(base+'/api/lectures').then(function(r){if(!r.ok)throw new Error('request failed');return r.json();}).then(function(data){
    var items=Array.isArray(data.items)?data.items:[];if(!items.length)return;
    var live=items.filter(function(x){return x.stream_url;}).sort(function(a,b){return Date.parse(b.starts_at||0)-Date.parse(a.starts_at||0);})[0];
    if(live){broadcast.hidden=false;broadcast.textContent='البث أو اللقاء القادم: '+live.title+' ';broadcast.appendChild(link('افتح البث',live.stream_url));}
    var dated=items.filter(function(x){return x.starts_at;}).sort(function(a,b){return Date.parse(a.starts_at)-Date.parse(b.starts_at);});
    if(dated.length){schedule.textContent='';dated.forEach(function(x){var row=document.createElement('div');row.className='row rv';var day=document.createElement('b');day.textContent=new Date(x.starts_at).toLocaleString('ar-EG',{weekday:'long',day:'numeric',month:'long',hour:'numeric',minute:'2-digit'});var title=document.createElement('span');title.textContent=x.title;var category=document.createElement('span');category.textContent=x.category||'محاضرة';row.append(day,title,category);schedule.appendChild(row);});}
    var recordings=items.filter(function(x){return x.recording_url;}).slice(0,6);
    if(recordings.length){archive.textContent='';recordings.forEach(function(x){var card=document.createElement('article');card.className='card rv';var tag=document.createElement('span');tag.className='tag';tag.textContent=x.category||'محاضرة';var title=document.createElement('h3');title.textContent=x.title;var desc=document.createElement('p');desc.textContent=x.description||'تسجيل من مكتبة أهل الأثر';card.append(tag,title,desc,link('مشاهدة التسجيل',x.recording_url));archive.appendChild(card);});}
  }).catch(function(){/* Keep the static fallback when the API is unavailable. */});
})();
