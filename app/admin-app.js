/* Extracted from app/admin.html so the page needs no inline script (CSP without unsafe-inline). */
const $=id=>document.getElementById(id);
let apiBase=window.AHL_API_BASE_URL||'';while(apiBase.endsWith('/'))apiBase=apiBase.slice(0,-1);const api=apiBase+'/api/lectures';let items=[];
function status(id,message,error){$(id).textContent=message;$(id).classList.toggle('error',!!error)}
async function token(){const value=await window.ahlAuth.getAccessToken();if(!value)throw Error('انتهت جلسة الدخول. سجّل الدخول مجددًا.');return value}
async function request(url,options={}){const access=await token();const headers={...options.headers,'Content-Type':'application/json','Authorization':'Bearer '+access};if(window.AHL_SUPABASE_CONFIG&&window.AHL_SUPABASE_CONFIG.anonKey)headers.apikey=window.AHL_SUPABASE_CONFIG.anonKey;const response=await fetch(url,{...options,headers});const data=await response.json().catch(()=>({}));if(!response.ok)throw Error(data.error||'تعذر تنفيذ الطلب');return data}
function resetForm(){$('lectureForm').reset();$('lectureId').value='';$('category').value='محاضرة';$('lectureSheikh').value='';$('lectureDuration').value='';$('lectureContentType').value='video';$('status').value='draft';$('formTitle').textContent='إضافة محاضرة جديدة';$('saveBtn').querySelector('span').textContent='حفظ المحاضرة'}
function fillForm(item){$('lectureId').value=item.id;$('title').value=item.title;$('category').value=item.category||'';$('lectureSheikh').value=item.sheikh||'';$('lectureDuration').value=item.duration_seconds==null?'':item.duration_seconds;$('lectureContentType').value=item.content_type||'video';$('description').value=item.description||'';$('streamUrl').value=item.stream_url||'';$('recordingUrl').value=item.recording_url||'';$('status').value=item.status;const startDate=item.starts_at?new Date(item.starts_at):null;$('startsAt').value=startDate&&Number.isFinite(startDate.getTime())?new Date(startDate.getTime()-startDate.getTimezoneOffset()*60000).toISOString().slice(0,16):'';$('formTitle').textContent='تعديل المحاضرة';$('saveBtn').querySelector('span').textContent='حفظ التعديلات';window.scrollTo({top:0,behavior:'smooth'})}
function render(){const list=$('lectureList');list.textContent='';$('totalCount').textContent=items.length;$('publishedCount').textContent=items.filter(item=>item.status==='published').length;$('draftCount').textContent=items.filter(item=>item.status==='draft').length;const query=$('lectureSearch').value.trim().toLocaleLowerCase('ar');const state=$('statusFilter').value;const visible=items.filter(item=>(state==='all'||item.status===state)&&(!query||[item.title,item.category,item.sheikh,item.description].some(value=>String(value||'').toLocaleLowerCase('ar').includes(query))));if(!visible.length){list.textContent=items.length?'لا توجد نتائج مطابقة للبحث أو التصفية.':'لا توجد محاضرات بعد. أضف أول محاضرة من النموذج أعلاه.';return}visible.forEach(item=>{const article=document.createElement('article');article.className='item';const content=document.createElement('div');const title=document.createElement('h3');title.textContent=item.title;const meta=document.createElement('p');meta.textContent=(item.starts_at?new Date(item.starts_at).toLocaleString('ar-EG')+' · ':'')+(item.category||'محاضرة')+' · '+(item.sheikh||'الشيخ غير محدد')+' · '+(item.duration_seconds==null?'المدة غير محددة':Math.floor(item.duration_seconds/60)+':'+String(item.duration_seconds%60).padStart(2,'0'))+' · '+({audio:'صوت',video:'فيديو',document:'مكتوب'}[item.content_type]||'غير محدد')+' · '+({published:'منشورة',draft:'مسودة',archived:'أرشيف'}[item.status]||item.status);content.append(title,meta);const actions=document.createElement('div');actions.className='actions';const edit=document.createElement('button');edit.type='button';edit.innerHTML='<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m14 5 5 5M4 20l4.5-1 11-11a2.1 2.1 0 0 0-3-3l-11 11L4 20Z"/></svg>تعديل';edit.onclick=()=>fillForm(item);const remove=document.createElement('button');remove.type='button';remove.innerHTML='<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3"/></svg>حذف';remove.className='danger';remove.onclick=async()=>{if(!confirm('هل تريد حذف هذه المحاضرة؟'))return;try{await request(api+'/'+item.id,{method:'DELETE'});await load()}catch(e){status('adminStatus',e.message,true)}};const pub=document.createElement('button');pub.type='button';if(item.status==='published'){pub.className='unpub';pub.textContent='إلغاء النشر';pub.onclick=async()=>{try{await window.adminSetLectureStatus(item,'draft')}catch(e){status('adminStatus',e.message,true)}}}else{pub.className='pub';pub.textContent='نشر';pub.onclick=async()=>{if(!confirm('نشر هذه المحاضرة للزوار الآن؟'))return;try{await window.adminSetLectureStatus(item,'published')}catch(e){status('adminStatus',e.message,true)}}}actions.append(pub,edit,remove);article.append(content,actions);list.append(article)})}
async function load(){const result=await request(api.replace('/api/lectures','/api/admin/lectures'));items=result.items||[];render();window.homeRender&&homeRender()}
async function adminSignIn(value,password,token){const raw=String(value||'').trim();if(raw.includes('@'))return token?window.ahlAuth.signInGated(raw,password,token):window.ahlAuth.signIn(raw,password);const response=await fetch(apiBase+'/api/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:raw,password:password,turnstileToken:token||undefined})});const data=await response.json().catch(()=>({}));if(!response.ok||!data||!data.access_token)throw new Error((data&&data.error)||'اسم المستخدم أو كلمة المرور غير صحيحة.');return window.ahlAuth.setSession(data.access_token,data.refresh_token)}
let adminTsId=null,adminTsPromise=null;
const adminSiteKey=()=>String(window.AHL_TURNSTILE_SITE_KEY||'').trim();
function adminLoadTurnstile(){if(window.turnstile)return Promise.resolve();if(!adminTsPromise)adminTsPromise=new Promise((ok,no)=>{const s=document.createElement('script');s.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';s.async=true;s.onload=()=>window.turnstile?ok():no(new Error('x'));s.onerror=()=>no(new Error('x'));document.head.appendChild(s)});return adminTsPromise}
async function adminPrepareTurnstile(){if(!adminSiteKey())return true;try{await adminLoadTurnstile();if(adminTsId===null)adminTsId=window.turnstile.render($('adminTurnstile'),{sitekey:adminSiteKey(),action:'auth',language:'ar'});return true}catch(e){status('loginStatus','تعذر تحميل التحقق الأمني. حاول مجددًا.',true);return false}}
$('loginForm').addEventListener('focusin',()=>{if(adminSiteKey()&&adminTsId===null)adminPrepareTurnstile()});
$('loginForm').addEventListener('submit',async event=>{event.preventDefault();let token='';try{if(adminSiteKey()){if(!await adminPrepareTurnstile())return;token=window.turnstile.getResponse(adminTsId)||'';if(!token){status('loginStatus','أكمل التحقق الأمني أولًا.',true);return}}const result=await adminSignIn($('email').value,$('password').value,token);if(result.error)throw result.error;await showAdmin()}catch(error){status('loginStatus',error.message,true)}finally{if(window.turnstile&&adminTsId!==null)window.turnstile.reset(adminTsId)}});
async function showAdmin(){try{await request(apiBase+'/api/admin/session');await load();$('loginPanel').hidden=true;$('adminPanel').hidden=false;$('homePanel').hidden=false;$('listPanel').hidden=false;$('supervisorPanel').hidden=false;$('statsPanel').hidden=false;$('auditPanel').hidden=false;status('adminStatus','تم التحقق من صلاحيات المشرف.');$('assistantPanel').hidden=false;$('membersPanel').hidden=false;$('qaPanel').hidden=false;$('dailyPanel').hidden=false;$('libraryPanel').hidden=false;$('forumPanel').hidden=false;loadForum();loadAssistantQuestions();loadSupervisors();loadQa();loadDaily();loadUsernames();loadMembers();loadEarly();loadAudit();startStats()}catch(error){status('loginStatus',error.message,true);await window.ahlAuth.signOut()}}
$('lectureForm').addEventListener('submit',async event=>{event.preventDefault();const id=$('lectureId').value;const starts=$('startsAt').value;const payload={title:$('title').value.trim(),category:$('category').value.trim(),description:$('description').value,starts_at:starts?new Date(starts).toISOString():null,stream_url:$('streamUrl').value.trim()||null,recording_url:$('recordingUrl').value.trim()||null,sheikh:$('lectureSheikh').value.trim(),duration_seconds:$('lectureDuration').value===''?null:Number($('lectureDuration').value),content_type:$('lectureContentType').value,status:$('status').value};$('saveBtn').disabled=true;try{await request(id?api+'/'+id:api,{method:id?'PATCH':'POST',body:JSON.stringify(payload)});status('adminStatus','تم حفظ المحاضرة.');resetForm();await load()}catch(error){status('adminStatus',error.message,true)}finally{$('saveBtn').disabled=false}});
$('lectureSearch').addEventListener('input',render);$('statusFilter').addEventListener('change',render);$('resetBtn').onclick=resetForm;$('logoutBtn').onclick=async()=>{await window.ahlAuth.signOut();location.reload()};

/* الأسئلة والأجوبة: مسودة حتى ينشرها مشرف، والزائر يقرأ المنشور فقط */
const qaApi=apiBase+'/api/admin/answered-questions';
const qaCategoryLabels={worship:'عبادات',transactions:'معاملات',creed:'عقيدة',family:'أسرة'};
let qaItems=[];
function qaStatus(message,error){status('qaStatusMessage',message,error)}
function qaReset(){$('qaForm').reset();$('qaId').value='';$('qaCategory').value='worship';$('qaStatus').value='draft';$('qaSaveBtn').querySelector('span').textContent='حفظ السؤال';qaQuotes=[];qaRenderQuotes()}
/* «الموقف»: أقوال الجواب. لا يُحفظ قول بلا نصّ وقائل وكتاب وموضع، والقاعدة نفسها في العامل. */
let qaQuotes=[];
function qaQuoteField(row,field,label,tag,value){
  const wrap=document.createElement('label');wrap.className='field';wrap.textContent=label;
  const input=document.createElement(tag);input.dataset.quoteField=field;
  if(tag==='textarea'){input.rows=2;input.maxLength=1200;input.required=true}else if(field==='volume'||field==='page'||field==='chunk'){input.type='number';input.min='0'}else{input.maxLength=field==='book'?300:200}
  input.value=value===undefined||value===null?'':String(value);wrap.appendChild(input);row.appendChild(wrap)}
function qaQuoteRow(quote){const q=quote||{};const row=document.createElement('div');row.className='quote-row';
  qaQuoteField(row,'text','النص الحرفي','textarea',q.text);
  qaQuoteField(row,'speaker','القائل','input',q.speaker);
  qaQuoteField(row,'book','الكتاب','input',q.book);
  qaQuoteField(row,'volume','الجزء','input',q.volume);
  qaQuoteField(row,'page','الصفحة','input',q.page);
  qaQuoteField(row,'chunk','الجزء النصّي (بلا صفحات)','input',q.chunk);
  const remove=document.createElement('button');remove.type='button';remove.className='danger';remove.textContent='حذف القول';
  remove.onclick=function(){row.remove()};row.appendChild(remove);return row}
function qaRenderQuotes(){const host=$('qaQuotes');if(!host)return;host.textContent='';qaQuotes.forEach(function(quote){host.appendChild(qaQuoteRow(quote))})}
function qaCollectQuotes(){const host=$('qaQuotes');if(!host)return[];const rows=[];Array.prototype.forEach.call(host.querySelectorAll('.quote-row'),function(row){const quote={};Array.prototype.forEach.call(row.querySelectorAll('[data-quote-field]'),function(input){const key=input.dataset.quoteField;const value=String(input.value||'').trim();if(!value)return;if(key==='volume'||key==='page'||key==='chunk'){const number=Number(value);if(Number.isFinite(number))quote[key]=number;return}quote[key]=value});if(quote.text)rows.push(quote)});return rows}
function qaFill(item){$('qaId').value=item.id;$('qaQuestion').value=item.question;$('qaAnswer').value=item.answer;$('qaCategory').value=item.category;$('qaStatus').value=item.status;qaQuotes=(item.quotes||[]).slice();qaRenderQuotes();$('qaSaveBtn').querySelector('span').textContent='حفظ التعديلات';window.scrollTo({top:0,behavior:'smooth'})}
function renderQa(){const list=$('qaList');list.textContent='';if(!qaItems.length){list.textContent='لا أسئلة وأجوبة بعد. أضف أول سؤال من النموذج أعلاه، وابقِه مسودة حتى تجهز.';return}qaItems.forEach(function(item){const article=document.createElement('article');article.className='item';const content=document.createElement('div');const title=document.createElement('h3');title.textContent=item.question;const meta=document.createElement('p');meta.textContent=(qaCategoryLabels[item.category]||item.category)+' · '+(item.status==='published'?'منشور':'مسودة');content.append(title,meta);const actions=document.createElement('div');actions.className='actions';const pub=document.createElement('button');pub.type='button';if(item.status==='published'){pub.className='unpub';pub.textContent='إلغاء النشر';pub.onclick=function(){qaSetStatus(item,'draft')}}else{pub.className='pub';pub.textContent='نشر';pub.onclick=function(){qaSetStatus(item,'published')}}const edit=document.createElement('button');edit.type='button';edit.textContent='تعديل';edit.onclick=function(){qaFill(item)};const remove=document.createElement('button');remove.type='button';remove.className='danger';remove.textContent='حذف';remove.onclick=async function(){if(!window.confirm('حذف هذا السؤال نهائيًا؟'))return;try{await request(qaApi+'/'+item.id,{method:'DELETE'});qaStatus('تم الحذف.');await loadQa()}catch(error){qaStatus(error.message,true)}};actions.append(pub,edit,remove);article.append(content,actions);list.append(article)})}
async function loadQa(){try{const result=await request(qaApi);qaItems=result.items||[];renderQa()}catch(error){qaStatus(error.message,true)}}
async function qaSetStatus(item,next){if(next==='published'&&!(item.quotes&&item.quotes.length)&&!window.confirm('هذا الجواب بلا أقوال بمصادرها؛ سيُنشر جوابًا للفريق بلا نسبة إلى عالِم. أنشر؟'))return;if(next==='published'&&(item.quotes&&item.quotes.length)&&!window.confirm('نشر هذا السؤال للزوار الآن؟'))return;try{await request(qaApi+'/'+item.id,{method:'PATCH',body:JSON.stringify({status:next})});qaStatus(next==='published'?'نُشر السؤال.':'أُعيد السؤال إلى المسودات.');await loadQa()}catch(error){qaStatus(error.message,true)}}
$('qaForm').addEventListener('submit',async function(event){event.preventDefault();const id=$('qaId').value;const payload={question:$('qaQuestion').value.trim(),answer:$('qaAnswer').value.trim(),category:$('qaCategory').value,status:$('qaStatus').value,quotes:qaCollectQuotes()};$('qaSaveBtn').disabled=true;try{await request(id?qaApi+'/'+id:qaApi,{method:id?'PATCH':'POST',body:JSON.stringify(payload)});qaStatus(id?'تم حفظ التعديلات.':'حُفظ السؤال.');qaReset();await loadQa()}catch(error){qaStatus(error.message,true)}finally{$('qaSaveBtn').disabled=false}});
$('qaResetBtn').onclick=qaReset;
$('qaAddQuote').onclick=function(){qaQuotes.push({});qaRenderQuotes()};
qaRenderQuotes();

const dailyApi=apiBase+'/api/admin/daily-questions';
const dailyCategoryLabels={creed:'عقيدة',worship:'عبادات',hadith:'حديث',manners:'أخلاق',family:'أسرة',quran:'قرآن'};
let dailyItems=[];
function dailyStatus(message,error){status('dailyStatusMessage',message,error)}
function dailyReset(){$('dailyForm').reset();$('dailyId').value='';$('dailyCategory').value='creed';$('dailyStatus').value='draft';$('dailySaveBtn').querySelector('span').textContent='حفظ السؤال'}
function dailyFill(item){$('dailyId').value=item.id;$('dailyQuestionInput').value=item.question;$('dailyAnswerInput').value=item.answer;$('dailyCategory').value=item.category;$('dailyStatus').value=item.status;$('dailySourceLabel').value=item.source_label||'';$('dailySourceUrl').value=item.source_url||'';$('dailySaveBtn').querySelector('span').textContent='حفظ التعديلات';window.scrollTo({top:0,behavior:'smooth'})}
function renderDaily(){const list=$('dailyList');list.textContent='';const published=dailyItems.filter(function(item){return item.status==='published'}).length;const summary=document.createElement('p');summary.className='muted';summary.textContent='في البنك '+dailyItems.length+' سؤالًا، المنشور منها '+published+'. الباقي مسودات لا يراها الزائر.';list.append(summary);if(!dailyItems.length){const empty=document.createElement('p');empty.textContent='البنك فارغ. أضف أول سؤال من النموذج أعلاه، وابقِه مسودة حتى تعتمده.';list.append(empty);return}dailyItems.forEach(function(item){const article=document.createElement('article');article.className='item';const content=document.createElement('div');const title=document.createElement('h3');title.textContent=item.question;const meta=document.createElement('p');meta.textContent=(dailyCategoryLabels[item.category]||item.category)+' · '+(item.status==='published'?'منشور':'مسودة')+' · المصدر: '+(item.source_label||'—');content.append(title,meta);const actions=document.createElement('div');actions.className='actions';const pub=document.createElement('button');pub.type='button';if(item.status==='published'){pub.className='unpub';pub.textContent='إلغاء النشر';pub.onclick=function(){dailySetStatus(item,'draft')}}else{pub.className='pub';pub.textContent='نشر';pub.onclick=function(){dailySetStatus(item,'published')}}const edit=document.createElement('button');edit.type='button';edit.textContent='تعديل';edit.onclick=function(){dailyFill(item)};const remove=document.createElement('button');remove.type='button';remove.className='danger';remove.textContent='حذف';remove.onclick=async function(){if(!window.confirm('حذف هذا السؤال من البنك نهائيًا؟'))return;try{await request(dailyApi+'/'+item.id,{method:'DELETE'});dailyStatus('تم الحذف.');await loadDaily()}catch(error){dailyStatus(error.message,true)}};actions.append(pub,edit,remove);article.append(content,actions);list.append(article)})}
async function loadDaily(){try{const result=await request(dailyApi);dailyItems=result.items||[];renderDaily()}catch(error){dailyStatus(error.message,true)}}
async function dailySetStatus(item,next){if(next==='published'&&!window.confirm('نشر هذا السؤال للزوار؟ سيكون هو سؤال اليوم في دوره.'))return;try{await request(dailyApi+'/'+item.id,{method:'PATCH',body:JSON.stringify({status:next})});dailyStatus(next==='published'?'نُشر السؤال.':'أُعيد السؤال إلى المسودات.');await loadDaily()}catch(error){dailyStatus(error.message,true)}}
$('dailyForm').addEventListener('submit',async function(event){event.preventDefault();const id=$('dailyId').value;const payload={question:$('dailyQuestionInput').value.trim(),answer:$('dailyAnswerInput').value.trim(),category:$('dailyCategory').value,status:$('dailyStatus').value,source_label:$('dailySourceLabel').value.trim(),source_url:$('dailySourceUrl').value.trim()||null};$('dailySaveBtn').disabled=true;try{await request(id?dailyApi+'/'+id:dailyApi,{method:id?'PATCH':'POST',body:JSON.stringify(payload)});dailyStatus(id?'تم حفظ التعديلات.':'حُفظ السؤال مسودة حتى تنشره.');dailyReset();await loadDaily()}catch(error){dailyStatus(error.message,true)}finally{$('dailySaveBtn').disabled=false}});
$('dailyResetBtn').onclick=dailyReset;

/* Supervisor management */
const supervisorsApi=apiBase+'/api/admin/supervisors';
function supervisorWhen(value){if(!value)return '';const d=new Date(value);if(isNaN(d.getTime()))return '';try{return d.toLocaleDateString('ar-EG',{day:'numeric',month:'long',year:'numeric'})}catch(e){return value.slice(0,10)}}
function renderSupervisors(items,me,canManage){const list=$('supervisorList');list.textContent='';$('supervisorForm').hidden=!canManage;$('supervisorNote').hidden=!!canManage;items.forEach(function(item){const li=document.createElement('li');const left=document.createElement('span');const mail=document.createElement('span');mail.className='sup-mail';mail.textContent=item.email||item.id;left.appendChild(mail);if(item.id===me){const tag=document.createElement('span');tag.className='sup-me';tag.textContent='أنت';left.appendChild(tag)}const when=document.createElement('span');when.className='sup-when';when.textContent=supervisorWhen(item.created_at);left.appendChild(document.createElement('br'));left.appendChild(when);li.appendChild(left);if(canManage){const remove=document.createElement('button');remove.type='button';remove.className='remove';remove.textContent='إزالة';remove.disabled=items.length<=1;remove.title=items.length<=1?'لا يمكن إزالة آخر مشرف':'إزالة هذا المشرف';remove.addEventListener('click',function(){removeSupervisor(item)});li.appendChild(remove)}list.appendChild(li)})}
async function loadSupervisors(){try{const result=await request(supervisorsApi);renderSupervisors(result.items||[],result.me,result.canManage===true);if(result.ownerConfigured===false){var note=$('supervisorNote');note.textContent='مالك الموقع غير مضبوط على العامل (OWNER_ADMIN_IDS أو OWNER_ADMIN_EMAILS)، فلا يمكن لأي حساب إضافة مشرفين أو إزالتهم حتى يُضبط السر ويُنشر العامل من جديد.';note.hidden=false}window.__sups=result;window.homeRender&&homeRender()}catch(error){status('supervisorStatus',error.message,true)}}
async function removeSupervisor(item){if(!window.confirm('إزالة '+((item&&item.email)||'')+' من المشرفين؟'))return;try{const result=await request(supervisorsApi+'/'+item.id,{method:'DELETE'});status('supervisorStatus','تمت الإزالة. بقي '+result.remaining+' مشرفًا.');await loadSupervisors()}catch(error){status('supervisorStatus',error.message,true)}}
$('supervisorForm').addEventListener('submit',async function(event){event.preventDefault();const email=$('supervisorEmail').value.trim();if(!email)return;$('addSupervisorBtn').disabled=true;try{const result=await request(supervisorsApi,{method:'POST',body:JSON.stringify({email:email})});status('supervisorStatus','أُضيف '+(result.item&&result.item.email||email)+' مشرفًا.');$('supervisorForm').reset();await loadSupervisors()}catch(error){status('supervisorStatus',error.message,true)}finally{$('addSupervisorBtn').disabled=false}});

/* Private visitor statistics */
const statsApi=apiBase+'/api/admin/stats';
function statNumber(value){try{return Number(value||0).toLocaleString('ar-EG')}catch(e){return String(value||0)}}
const statsSeen={};
function setQuiet(id,text){const el=$(id);if(!el||el.textContent===text)return;el.textContent=text}
function changed(key,value){const next=JSON.stringify(value==null?null:value);if(statsSeen[key]===next)return false;statsSeen[key]=next;return true}
function renderRank(listId,emptyId,rows){const items=Array.isArray(rows)?rows:[];if(!changed(listId,items))return;const list=$(listId);const empty=$(emptyId);list.textContent='';if(!items.length){empty.hidden=false;return}empty.hidden=true;items.forEach(function(row){const li=document.createElement('li');const name=document.createElement('span');name.className='rank-name';name.textContent=row.name||'';name.title=row.name||'';const hits=document.createElement('span');hits.className='rank-hits';hits.textContent=statNumber(row.hits);li.appendChild(name);li.appendChild(hits);list.appendChild(li)})}
function accountWhen(value){if(!value)return '';const d=new Date(value);if(isNaN(d.getTime()))return '';try{return d.toLocaleDateString('ar-EG',{day:'numeric',month:'long',year:'numeric'})}catch(e){return String(value).slice(0,10)}}
function renderAccounts(accounts){if(!accounts){setQuiet('accTotal',statNumber(0));setQuiet('accToday',statNumber(0));setQuiet('accWeek',statNumber(0));$('accEmpty').hidden=false;setQuiet('statsAccountsNote','تعذر قراءة الحسابات الآن.');return}
setQuiet('accTotal',statNumber(accounts.total));setQuiet('accToday',statNumber(accounts.today));setQuiet('accWeek',statNumber(accounts.week));
const newest=Array.isArray(accounts.newest)?accounts.newest:[];if(changed('accNewest',newest)){const list=$('accNewest');list.textContent='';if(!newest.length){$('accEmpty').hidden=false}else{$('accEmpty').hidden=true;newest.forEach(function(row){const li=document.createElement('li');const mail=document.createElement('span');mail.className='acc-mail';mail.textContent=row.email||'—';mail.title=row.email||'';const when=document.createElement('span');when.className='acc-when';when.textContent=accountWhen(row.created_at);li.appendChild(mail);li.appendChild(when);list.appendChild(li)})}}
const stamp=accounts.fetchedAt?new Date(accounts.fetchedAt):null;const fresh=stamp&&!isNaN(stamp.getTime())?stamp.toLocaleTimeString('ar-EG',{hour:'2-digit',minute:'2-digit'}):'';setQuiet('statsAccountsNote','تُقرأ من خدمة الحسابات بصلاحية الخادم. آخر تحديث: '+(fresh||'غير معروف')+(accounts.truncated?' (العدد تقديري لكبر عدد الحسابات).':''))}
let statsBusy=false,statsTimer=null,statsStopped=false;
function statsStamp(){const el=$('statsUpdated');if(!el)return;try{el.textContent='آخر تحديث '+new Date().toLocaleTimeString('ar-EG',{hour:'2-digit',minute:'2-digit',second:'2-digit'})}catch(e){el.textContent=''}}
async function loadStats(){if(statsBusy||statsStopped)return;statsBusy=true;try{const result=await request(statsApi);setQuiet('statToday',statNumber(result.today));setQuiet('statYesterday',statNumber(result.yesterday));setQuiet('statWeek',statNumber(result.week));setQuiet('statTotal',statNumber(result.total));renderRank('statsTopPages','statsPagesEmpty',result.topPages);renderRank('statsTopItems','statsItemsEmpty',result.topItems);renderAccounts(result.accounts);status('statsStatus',result.ready?'':'العدّاد غير مهيأ على هذا النشر بعد.');statsStamp();window.__stats=result;window.homeRender&&homeRender()}catch(error){status('statsStatus',error.message,true)}finally{statsBusy=false}}
function startStats(){statsStopped=false;if(statsTimer)return;loadStats();statsTimer=setInterval(function(){if(document.hidden)return;loadStats()},10000)}
function stopStats(){statsStopped=true;if(statsTimer){clearInterval(statsTimer);statsTimer=null}}
document.addEventListener('visibilitychange',function(){if(document.hidden){if(statsTimer){clearInterval(statsTimer);statsTimer=null}}else if(!statsStopped){startStats()}});
window.addEventListener('pagehide',stopStats);

/* Password recovery on the admin sign-in */
function adminRecoveryFromUrl(){return /(?:^|[#&?])type=recovery(?:$|[&#?])/.test(location.hash)||/(?:^|[#&?])type=recovery(?:$|[&#?])/.test(location.search)}
function adminClearRecoveryUrl(){try{var search=location.search.replace(/([?&])(type|error|error_code|error_description)=[^&]*/g,'$1').replace(/[?&]$/,'');if(search==='?')search='';history.replaceState(null,'',location.pathname+search)}catch(e){}}
function showAdminRecovery(message){$('loginPanel').hidden=false;$('adminPanel').hidden=true;$('homePanel').hidden=true;$('listPanel').hidden=true;$('supervisorPanel').hidden=true;$('statsPanel').hidden=true;var panel=$('adminResetPanel');if(panel)panel.hidden=false;if(message)status('loginStatus',message);if(adminSiteKey())adminPrepareTurnstile();var focus=$('adminNewPassword');if(focus)try{focus.focus()}catch(e){}}
async function askForAdminReset(){
  var email=$('email').value.trim();
  if(!email){status('loginStatus','اكتب بريدك الإلكتروني أولًا ثم اضغط «نسيت كلمة المرور».',true);$('email').focus();return;}
  var captcha='';
  if(adminSiteKey()){
    if(!await adminPrepareTurnstile())return;
    captcha=window.turnstile.getResponse(adminTsId)||'';
    if(!captcha){status('loginStatus','أكمل التحقق الأمني أولًا.',true);return;}
  }
  $('adminResetBtn').disabled=true;
  try{var result=await window.ahlAuth.requestPasswordReset(email,captcha);if(result&&result.error)throw result.error;status('loginStatus','إذا كان البريد مسجلًا، فستصلك رسالة استعادة كلمة المرور. افتح الرابط من بريدك.');}
  catch(e){status('loginStatus','تعذر إرسال رابط الاستعادة: '+e.message,true);}
  finally{$('adminResetBtn').disabled=false;if(window.turnstile&&adminTsId!==null)window.turnstile.reset(adminTsId);}
}
async function saveAdminPassword(){
  var password=$('adminNewPassword').value, again=$('adminNewPassword2').value;
  if(password.length<8){status('loginStatus','كلمة المرور يجب ألا تقل عن 8 أحرف.',true);$('adminNewPassword').focus();return;}
  if(password!==again){status('loginStatus','الكلمتان غير متطابقتين.',true);$('adminNewPassword2').focus();return;}
  $('adminUpdatePasswordBtn').disabled=true;status('loginStatus','جارٍ حفظ كلمة المرور…');
  try{var result=await window.ahlAuth.updatePassword(password);if(result&&result.error)throw result.error;adminClearRecoveryUrl();$('adminResetPanel').hidden=true;$('adminNewPassword').value='';$('adminNewPassword2').value='';$('adminRecoveryRetryBtn').hidden=true;status('loginStatus','تم تحديث كلمة المرور. سجّل الدخول بها الآن.');$('adminPanel').hidden=true;}
  catch(e){$('adminRecoveryRetryBtn').hidden=false;status('loginStatus','تعذر تحديث كلمة المرور: '+e.message+' — إن انتهى الرابط فاطلب رابطًا جديدًا.',true);}
  finally{$('adminUpdatePasswordBtn').disabled=false;}
}

/* Usernames and the action log */
const usernamesApi=apiBase+'/api/admin/usernames';
const auditApi=apiBase+'/api/admin/audit';
const AUDIT_LABELS={supervisor_added:'أضاف مشرفًا',supervisor_removed:'أزال مشرفًا',username_saved:'ربط اسم دخول',username_removed:'حذف اسم دخول',lecture_added:'أضاف محاضرة',lecture_updated:'عدّل محاضرة',lecture_deleted:'حذف محاضرة'};
function whenStamp(value){if(!value)return '';const d=new Date(value);if(isNaN(d.getTime()))return '';try{return d.toLocaleString('ar-EG',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'})}catch(e){return String(value).slice(0,16)}}
function renderUsernames(items){const list=$('usernameList');list.textContent='';if(!items.length){const li=document.createElement('li');li.textContent='لا أسماء دخول بعد. أضف اسمًا لكل مشرف.';list.appendChild(li);return}items.forEach(function(item){const li=document.createElement('li');const left=document.createElement('span');const name=document.createElement('span');name.className='sup-mail';name.textContent=item.username;left.appendChild(name);const mail=document.createElement('span');mail.className='sup-when';mail.textContent=item.email||'';left.appendChild(document.createElement('br'));left.appendChild(mail);const remove=document.createElement('button');remove.type='button';remove.className='remove';remove.textContent='إزالة';remove.addEventListener('click',function(){removeUsername(item.username)});li.appendChild(left);li.appendChild(remove);list.appendChild(li)})}
async function loadUsernames(){try{const result=await request(usernamesApi);$('usernamesPanel').hidden=result.canManage!==true;$('usernamesNote').hidden=result.canManage===true;renderUsernames(result.items||[])}catch(error){$('usernamesPanel').hidden=true;$('usernamesNote').hidden=false}}
async function removeUsername(username){if(!window.confirm('إزالة اسم الدخول '+username+'؟'))return;try{await request(usernamesApi+'/'+encodeURIComponent(username),{method:'DELETE'});status('usernameStatus','تمت الإزالة.');await loadUsernames()}catch(error){status('usernameStatus',error.message,true)}}
function renderAudit(items){const list=$('auditList');list.textContent='';if(!items.length){const li=document.createElement('li');li.textContent='لا إجراءات مسجلة بعد.';list.appendChild(li);return}items.forEach(function(row){const li=document.createElement('li');const head=document.createElement('div');head.className='audit-head';const what=document.createElement('span');what.className='audit-what';what.textContent=AUDIT_LABELS[row.action]||row.action;const when=document.createElement('span');when.className='audit-when';when.textContent=whenStamp(row.ts);head.appendChild(what);head.appendChild(when);const who=document.createElement('span');who.className='audit-who';who.textContent=(row.actor_email||'—')+(row.target?' · '+row.target:'');li.appendChild(head);li.appendChild(who);list.appendChild(li)})}
async function loadAudit(){try{const result=await request(auditApi);renderAudit(result.items||[]);window.__audit=result.items||[];window.homeRender&&homeRender()}catch(error){status('auditStatus',error.message,true)}}
$('usernameForm').addEventListener('submit',async function(event){event.preventDefault();const username=$('usernameName').value.trim().toLowerCase(),email=$('usernameEmail').value.trim();if(!username||!email)return;$('saveUsernameBtn').disabled=true;try{await request(usernamesApi,{method:'POST',body:JSON.stringify({username:username,email:email})});status('usernameStatus','تم حفظ اسم الدخول.');$('usernameForm').reset();await loadUsernames();loadAudit()}catch(error){status('usernameStatus',error.message,true)}finally{$('saveUsernameBtn').disabled=false}});
if(!window.ahlAuth||!window.ahlAuth.configured){status('loginStatus','إعداد Supabase غير مكتمل. أضف الرابط والمفتاح العام إلى app/supabase-config.js.',true)}else{$('adminResetBtn').addEventListener('click',askForAdminReset);$('adminUpdatePasswordBtn').addEventListener('click',saveAdminPassword);$('adminRecoveryRetryBtn').addEventListener('click',askForAdminReset);if(adminRecoveryFromUrl())showAdminRecovery('');window.ahlAuth.init(state=>{if(state.event==='PASSWORD_RECOVERY'){showAdminRecovery('أدخل كلمة المرور الجديدة لإكمال الاستعادة.');return}if(state.user)showAdmin()})}

/* ===== Interactive home + assistant (reads the same live data the tabs already load; no new API calls except the existing lecture PATCH) ===== */
(function(){
var TZ='Africa/Cairo',COL=['#CDE3EA','#DDF27A','#F4C9C0','#F2E2B8','#CFE8D5','#6B1E24'];
function nf(v){try{return Number(v||0).toLocaleString('ar-EG')}catch(e){return String(v||0)}}
function el(tag,cls,text){var n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n}
function cday(d){try{return new Date(d).toLocaleDateString('en-CA',{timeZone:TZ})}catch(e){return ''}}
function go(tab){if(window.ahlAdminSetTab)window.ahlAdminSetTab(tab,true)}
function lecs(){try{return Array.isArray(items)?items:[]}catch(e){return []}}
var range=7;
function bars(host,rows,opts){host.textContent='';opts=opts||{};host.classList.toggle('many',rows.length>10);host.classList.toggle('few',rows.length<=4);var max=Math.max.apply(null,rows.map(function(r){return r.v}).concat([1]));rows.forEach(function(r,i){var b=el('div','b');if(opts.values)b.appendChild(el('span','v',nf(r.v)));var col=el('div','col');var f=el('div','fill');f.style.height=Math.max(r.v?6:0,Math.round(r.v/max*100))+'%';f.style.background=r.c||COL[i%COL.length];col.appendChild(f);b.appendChild(col);b.appendChild(el('span','lb',r.l));host.appendChild(b)})}
function hbars(host,rows,empty){host.textContent='';var max=Math.max.apply(null,rows.map(function(r){return r.v}).concat([1]));if(!rows.length){if(empty)empty.hidden=false;return}if(empty)empty.hidden=true;rows.forEach(function(r,i){var w=el('div','r');var t=el('div','t');t.appendChild(el('span','',r.l));t.appendChild(el('span','',nf(r.v)));var tr=el('div','tr');var f=document.createElement('i');f.style.width=Math.max(4,Math.round(r.v/max*100))+'%';f.style.background=r.c||COL[i%COL.length];tr.appendChild(f);w.appendChild(t);w.appendChild(tr);host.appendChild(w)})}
function donut(rows){var svg=document.getElementById('hmDonut'),lg=document.getElementById('hmLegend');svg.textContent='';lg.textContent='';var NS='http://www.w3.org/2000/svg',total=rows.reduce(function(a,r){return a+r.v},0),C=2*Math.PI*42,off=0;var bg=document.createElementNS(NS,'circle');['cx','cy'].forEach(function(k){bg.setAttribute(k,60)});bg.setAttribute('r',42);bg.setAttribute('fill','none');bg.setAttribute('stroke','#F1F0EB');bg.setAttribute('stroke-width',16);svg.appendChild(bg);rows.forEach(function(r){if(r.v){var c=document.createElementNS(NS,'circle');c.setAttribute('cx',60);c.setAttribute('cy',60);c.setAttribute('r',42);c.setAttribute('fill','none');c.setAttribute('stroke',r.c);c.setAttribute('stroke-width',16);var len=r.v/total*C;c.setAttribute('stroke-dasharray',len+' '+(C-len));c.setAttribute('stroke-dashoffset',-off);c.setAttribute('transform','rotate(-90 60 60)');svg.appendChild(c);off+=len}var s=el('span');var i=document.createElement('i');i.style.background=r.c;s.appendChild(i);s.appendChild(document.createTextNode(r.l+' '+nf(r.v)));lg.appendChild(s)});var t=document.createElementNS(NS,'text');t.setAttribute('x',60);t.setAttribute('y',68);t.setAttribute('text-anchor','middle');t.setAttribute('font-size',26);t.setAttribute('font-weight',800);t.setAttribute('fill','#14211C');t.textContent=nf(total);svg.appendChild(t)}
function auditBuckets(){var rows=(window.__audit||[]).filter(function(r){return r&&r.ts});var out=[],today=cday(new Date());if(range===1){var hrs=new Array(24).fill(0);rows.forEach(function(r){if(cday(r.ts)===today){var h=+new Date(r.ts).toLocaleString('en-GB',{timeZone:TZ,hour:'2-digit',hour12:false});hrs[h%24]++}});for(var h=0;h<24;h++)out.push({l:h%6===0?String(h):'',v:hrs[h],c:'#173F35'});return out}var n=range,counts={};rows.forEach(function(r){var k=cday(r.ts);counts[k]=(counts[k]||0)+1});for(var i=n-1;i>=0;i--){var d=new Date(Date.now()-i*864e5),k=cday(d);var lb=n===7?d.toLocaleDateString('ar-EG',{timeZone:TZ,weekday:'short'}):(i%5===0?d.toLocaleDateString('en-GB',{timeZone:TZ,day:'numeric'}):'');out.push({l:lb,v:counts[k]||0,c:i===0?'#DDF27A':'#173F35'})}return out}
function drafts(){return lecs().filter(function(x){return x.status==='draft'})}
function newest(a){return a.slice().sort(function(x,y){return String(y.created_at||y.updated_at||y.starts_at||'').localeCompare(String(x.created_at||x.updated_at||x.starts_at||''))})[0]}
async function setStatus(item,status){await request(api+'/'+item.id,{method:'PATCH',body:JSON.stringify({status:status})});await load()}
window.adminSetLectureStatus=setStatus;
function need(tag,cls,text,btns){var n=el('div','n');var t=el('span','hm-chip '+cls,tag);t.style.width='fit-content';n.appendChild(t);n.appendChild(el('strong','',text));var row=el('div','row');btns.forEach(function(b){var x=el('button',b.cta?'cta':'ghost',b.t);x.type='button';x.onclick=b.f;row.appendChild(x)});n.appendChild(row);return n}
function publishFlow(item){if(!item||!window.confirm('نشر «'+item.title+'» للزوار الآن؟'))return;setStatus(item,'published').catch(function(e){status('adminStatus',e.message,true)})}
function filterDrafts(){var f=document.getElementById('statusFilter');f.value='draft';f.dispatchEvent(new Event('change'));go('lectures')}
window.homeRender=function(){
 var L=lecs(),S=window.__stats||{},A=S.accounts||{},sups=(window.__sups&&window.__sups.items)||[];
 var d=new Date(),dp=new Intl.DateTimeFormat('en-GB',{timeZone:TZ,day:'2-digit',month:'2-digit'}).format(d).split('/');
 document.getElementById('hmDate').textContent=dp[0]+'.'+dp[1];
 var me=sups.find&&sups.find(function(s){return window.__sups&&s.id===window.__sups.me});document.getElementById('hmWho').textContent=me&&me.email?me.email:'لوحة اليوم';
 document.getElementById('hmPillLec').textContent=nf(L.length);document.getElementById('hmPillSup').textContent=nf(sups.length);
 var pub=L.filter(function(x){return x.status==='published'}).length,dr=drafts().length,arch=L.filter(function(x){return x.status==='archived'}).length;
 var today=+S.today||0,yest=+S.yesterday||0,week=+S.week||0;
 document.getElementById('hmVisits').textContent=nf(today);
 var dl=document.getElementById('hmDelta');if(S.ready===false||!('today' in S)){dl.hidden=true}else{var diff=yest?Math.round((today-yest)/yest*100):null;dl.hidden=diff===null;if(diff!==null){dl.textContent=(diff>=0?'+':'')+diff+'%';dl.className='hm-delta'+(diff<0?' down':'')}}
 document.getElementById('hmVisitsSub').textContent=S.ready===false?'العدّاد غير مهيأ على هذا النشر بعد.':'أمس '+nf(yest)+' · الأسبوع '+nf(week)+' · الإجمالي '+nf(S.total)+' · تتحدّث كل ١٠ ثوانٍ';
 bars(document.getElementById('hmVisitBars'),[{l:'أمس',v:yest,c:'#CDE3EA'},{l:'اليوم',v:today,c:'#DDF27A'},{l:'متوسط اليوم',v:Math.round(week/7),c:'#F2E2B8'}],{values:true});
 /* brief */
 var b=document.getElementById('hmBrief');b.textContent='';function em(t){b.appendChild(el('em','',t))}
 b.appendChild(document.createTextNode('اليوم '));em(nf(today)+' زيارة');b.appendChild(document.createTextNode(yest?(today>=yest?' وهو أعلى من أمس. ':' وهو أقل من أمس. '):'. '));
 if(dr){b.appendChild(document.createTextNode('عندك '));em(nf(dr)+' مسودة');b.appendChild(document.createTextNode(' بانتظار النشر. '))}else b.appendChild(document.createTextNode('لا مسودات معلّقة. '));
 if(A.today){em(nf(A.today)+' حساب جديد');b.appendChild(document.createTextNode(' اليوم.'))}
 /* needs you */
 var N=document.getElementById('hmNeed');N.textContent='';var any=false;
 if(dr){any=true;var nd=newest(drafts());N.appendChild(need('بانتظار النشر','c-rose',nf(dr)+' مسودة لم تُنشر. أحدثها: «'+(nd&&nd.title||'')+'»',[{t:'انشر أحدثها',cta:1,f:function(){publishFlow(nd)}},{t:'راجع المسودات',f:filterDrafts}]))}
 var todayLec=L.filter(function(x){return x.starts_at&&cday(x.starts_at)===cday(d)});
 if(todayLec.length){any=true;var tl=todayLec[0];N.appendChild(need('محاضرة اليوم','c-sky','«'+tl.title+'» موعدها '+new Date(tl.starts_at).toLocaleTimeString('ar-EG',{timeZone:TZ,hour:'2-digit',minute:'2-digit'})+(tl.status==='published'?'':' وحالتها لم تُنشر بعد'),[{t:'افتح للتعديل',cta:1,f:function(){fillForm(tl)}}]))}
 var norec=L.filter(function(x){return x.status==='published'&&!x.recording_url&&x.starts_at&&new Date(x.starts_at)<d});
 if(norec.length){any=true;N.appendChild(need('بلا تسجيل','c-sand',nf(norec.length)+' محاضرة منشورة انتهى موعدها وليس لها رابط تسجيل',[{t:'افتح أولها',cta:1,f:function(){fillForm(norec[0])}}]))}
 if(S.ready===false){any=true;N.appendChild(need('تنبيه','c-rose','عدّاد الزيارات غير مهيأ على هذا النشر',[{t:'افتح الزيارات',f:function(){go('stats')}}]))}
 if(!any)N.appendChild(need('كل شيء تمام','c-mint','لا شيء يحتاج انتباهك الآن.',[{t:'أضف محاضرة',cta:1,f:function(){go('add')}}]));
 /* tiles */
 var T=document.getElementById('hmTiles');T.textContent='';
 [['المحاضرات',L.length,'t-sky','','lectures'],['منشورة',pub,'t-lime','تظهر للزوار','lectures'],['مسودات',dr,'t-rose','بانتظار النشر','draft'],['الحسابات',A.total||0,'t-sand','+'+nf(A.today||0)+' اليوم','stats'],['المشرفون',sups.length,'t-mint',window.__sups&&window.__sups.canManage?'تديرهم أنت':'عرض فقط','supervisors'],['زيارات الأسبوع',week,'t-dark','أمس '+nf(yest),'stats']].forEach(function(t){var x=el('button','hm-tile '+t[2]);x.type='button';x.appendChild(el('span','',t[0]));x.appendChild(el('strong','',nf(t[1])));x.appendChild(el('em','',t[3]));x.onclick=function(){t[4]==='draft'?filterDrafts():go(t[4])};T.appendChild(x)});
 /* charts */
 var ab=auditBuckets();bars(document.getElementById('hmAct'),ab);var tot=ab.reduce(function(a,r){return a+r.v},0);document.getElementById('hmActSub').textContent=nf(tot)+' إجراء إداري '+(range===1?'اليوم':'في آخر '+nf(range)+' يومًا')+(window.__audit&&window.__audit.length>=50?' (من آخر الإجراءات المسجلة)':'');
 donut([{l:'منشورة',v:pub,c:'#DDF27A'},{l:'مسودة',v:dr,c:'#F4C9C0'},{l:'أرشيف',v:arch,c:'#CDE3EA'}]);
 var ty={video:0,audio:0,document:0};L.forEach(function(x){if(x.content_type in ty)ty[x.content_type]++});hbars(document.getElementById('hmTypes'),[{l:'فيديو',v:ty.video,c:'#173F35'},{l:'صوت',v:ty.audio,c:'#B18A43'},{l:'مكتوب',v:ty.document,c:'#CDE3EA'}]);
 hbars(document.getElementById('hmPages'),(S.topPages||[]).slice(0,5).map(function(r,i){return{l:r.name||'',v:+r.hits||0,c:COL[i%COL.length]}}),document.getElementById('hmPagesEmpty'));
 var ac=document.getElementById('hmAcc');ac.textContent='';(A.newest||[]).slice(0,3).forEach(function(r){var li=el('li');li.appendChild(el('span','a',r.email||'—'));li.appendChild(el('span','w',r.created_at?new Date(r.created_at).toLocaleDateString('ar-EG',{day:'numeric',month:'short'}):''));ac.appendChild(li)});if(!ac.children.length)ac.appendChild(el('li','',A.total===undefined?'جارٍ التحميل…':'لا حسابات بعد'));
 var au=document.getElementById('hmAudit');au.textContent='';(window.__audit||[]).slice(0,3).forEach(function(r){var li=el('li');li.appendChild(el('span','a',(AUDIT_LABELS[r.action]||r.action)+(r.target?' · '+r.target:'')));li.appendChild(el('span','w',r.ts?new Date(r.ts).toLocaleDateString('ar-EG',{day:'numeric',month:'short'}):''));au.appendChild(li)});if(!au.children.length)au.appendChild(el('li','','لا إجراءات بعد'));
};
document.getElementById('hmRange').addEventListener('click',function(e){var b=e.target.closest('[data-r]');if(!b)return;range=+b.getAttribute('data-r');this.querySelectorAll('button').forEach(function(x){x.setAttribute('aria-pressed',x===b?'true':'false')});window.homeRender()});

/* ---- assistant ---- */
var sheet=document.getElementById('asstSheet'),log=document.getElementById('asstLog'),inp=document.getElementById('asstInput'),started=false;
function norm(s){return String(s||'').toLowerCase().replace(/[\u064B-\u0652\u0640]/g,'').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(/[؟?!.,،]/g,' ').replace(/\s+/g,' ').trim()}
function say(text,cards){var m=el('div','msg');m.appendChild(document.createTextNode(text));var ts=el('span','ts',new Date().toLocaleTimeString('ar-EG',{timeZone:TZ,hour:'2-digit',minute:'2-digit'}));m.appendChild(ts);if(cards&&cards.length){var c=el('div','cards');cards.forEach(function(x){c.appendChild(x)});m.appendChild(c)}log.appendChild(m);log.scrollTop=log.scrollHeight;return m}
function me(text){var m=el('div','msg me',text);log.appendChild(m);log.scrollTop=log.scrollHeight}
function card(text,btns){var c=el('div','card');c.appendChild(el('span','',text));var r=el('div','row');btns.forEach(function(b){var x=el('button',b.cta?'cta':'ghost',b.t);x.type='button';x.onclick=b.f;r.appendChild(x)});c.appendChild(r);return c}
function findLec(q){var t=norm(q);if(!t)return[];return lecs().filter(function(x){return norm(x.title).indexOf(t)>-1||norm(x.category).indexOf(t)>-1||norm(x.sheikh).indexOf(t)>-1})}
function act(kind,q){var found=findLec(q);if(!found.length)return say('ما لقيت محاضرة بهذا الاسم: «'+q+'».');var target=kind==='publish'?'published':kind==='archive'?'archived':'draft';var word={published:'نشر',archived:'أرشفة',draft:'تحويل إلى مسودة'}[target];var list=found.slice(0,3);say(found.length>3?'لقيت '+nf(found.length)+' محاضرة، هذه أقرب ٣. أكّد الإجراء على ما تريد:':'أكّد قبل ما أنفّذ:',list.map(function(it){var c=card(word+' «'+it.title+'»؟',[{t:'نعم، '+word,cta:1,f:function(){c.querySelectorAll('button').forEach(function(b){b.disabled=true});setStatus(it,target).then(function(){say('تم: '+word+' «'+it.title+'».')}).catch(function(e){say('تعذّر التنفيذ: '+e.message)})}},{t:'إلغاء',f:function(){c.remove()}}]);return c}))}
function rest(q){return q.replace(/^(انشر|ارشف|الغ نشر|الغي نشر|ابحث عن|ابحث|دور على|اعرض)\s*/,'').replace(/^(محاضره|محاضرة)\s*/,'')}
function answer(raw){var q=norm(raw),S=window.__stats||{},A=S.accounts||{},L=lecs();
 if(!q)return;
 if(/^(الغ|الغي) نشر/.test(q))return act('unpublish',rest(q));
 if(/^انشر/.test(q))return act('publish',rest(q));
 if(/^ارشف/.test(q))return act('archive',rest(q));
 if(/^(ابحث|دور|اعرض) /.test(q)&&!/مسود|حساب|زيار/.test(q)){var s=rest(q),f=findLec(s);var sb=document.getElementById('lectureSearch');sb.value=s;sb.dispatchEvent(new Event('input'));document.getElementById('statusFilter').value='all';document.getElementById('statusFilter').dispatchEvent(new Event('change'));go('lectures');return say(f.length?'لقيت '+nf(f.length)+' محاضرة وفتحتها لك في قائمة المحاضرات.':'ما لقيت نتائج لـ «'+s+'».')}
 if(/(اضف|اضافه|انشئ|جديد).*(محاضر)|محاضره جديده/.test(q)){go('add');return say('فتحت لك نموذج إضافة محاضرة.')}
 if(/مسود/.test(q)){var D=drafts();if(!D.length)return say('لا توجد مسودات. كل المحاضرات منشورة أو مؤرشفة.');return say('عندك '+nf(D.length)+' مسودة. أحدث ٣:',D.slice(0,3).map(function(it){return card('«'+it.title+'»',[{t:'انشر',cta:1,f:function(){act('publish',it.title)}},{t:'عدّل',f:function(){sheet.hidden=true;fillForm(it)}}])}))}
 if(/زيار|زوار|دخول/.test(q)){if(S.ready===false||!('today' in S))return say('عدّاد الزيارات غير جاهز الآن.');return say('اليوم '+nf(S.today)+' زيارة، أمس '+nf(S.yesterday)+'، آخر ٧ أيام '+nf(S.week)+'، والإجمالي '+nf(S.total)+'.'+((S.topPages||[])[0]?' أكثر صفحة فتحًا: '+S.topPages[0].name+'.':''),[card('تفاصيل الزيارات',[{t:'افتح الزيارات',cta:1,f:function(){sheet.hidden=true;go('stats')}}])])}
 if(/حساب|مسجل|اشتراك|تسجيل/.test(q)&&!/سجل الاجراء/.test(q)){if(A.total===undefined)return say('بيانات الحسابات غير جاهزة الآن.');return say('إجمالي الحسابات '+nf(A.total)+'، منها '+nf(A.today)+' اليوم و'+nf(A.week)+' في آخر ٧ أيام.'+((A.newest||[])[0]?' أحدث حساب: '+A.newest[0].email+'.':''))}
 if(/مشرف/.test(q)){var P=window.__sups;if(!P)return say('قائمة المشرفين غير جاهزة الآن.');return say('عدد المشرفين '+nf((P.items||[]).length)+'. '+(P.canManage?'تقدر تضيف أو تزيل من تبويب المشرفين.':'القائمة للعرض فقط لأن الإدارة لصاحب الحساب.'),[card('تبويب المشرفين',[{t:'افتحه',cta:1,f:function(){sheet.hidden=true;go('supervisors')}}])])}
 if(/سجل|اجراء|نشاط/.test(q)){var U=(window.__audit||[]).slice(0,3);if(!U.length)return say('لا إجراءات مسجلة بعد.');return say('آخر الإجراءات:\n'+U.map(function(r){return '• '+(AUDIT_LABELS[r.action]||r.action)+(r.target?' ('+r.target+')':'')+' — '+(r.actor_email||'')}).join('\n'))}
 if(/منشور/.test(q))return say('المنشورة '+nf(L.filter(function(x){return x.status==='published'}).length)+' من أصل '+nf(L.length)+' محاضرة.');
 if(/محاضر/.test(q))return say('عندك '+nf(L.length)+' محاضرة: '+nf(L.filter(function(x){return x.status==='published'}).length)+' منشورة، '+nf(drafts().length)+' مسودة.');
 if(/ملخص|اليوم|جديد|مستجد/.test(q)){go('home');sheet.hidden=true;return}
 say('أقدر أجاوبك على: الزيارات، الحسابات، المسودات، المحاضرات، المشرفين، سجل الإجراءات. وأنفّذ: «انشر ...» و«ارشف ...» و«ابحث عن ...» و«أضف محاضرة». أي تغيير أطلب تأكيدك قبله.')}
var SUG=['كم زيارة اليوم؟','عرض المسودات','كم حساب جديد؟','آخر الإجراءات','أضف محاضرة'];
var sg=document.getElementById('asstSugg');SUG.forEach(function(t){var b=el('button','',t);b.type='button';b.onclick=function(){send(t)};sg.appendChild(b)});
function send(t){me(t);inp.value='';var w=say('');w.firstChild.remove();var ty=el('span','typing');ty.innerHTML='<i></i><i></i><i></i>';w.insertBefore(ty,w.firstChild);setTimeout(function(){w.remove();answer(t)},320)}
function open(){sheet.hidden=false;if(!started){started=true;say('أهلًا. أقرأ لك بيانات اللوحة الحية وأنفّذ إجراءات بسيطة بعد تأكيدك. اسأل مثلًا: «كم زيارة اليوم؟» أو «انشر ...».')}setTimeout(function(){inp.focus()},60)}
document.getElementById('asstOpen').onclick=open;document.getElementById('asstOpen2').onclick=open;document.getElementById('asstClose').onclick=function(){sheet.hidden=true};
sheet.addEventListener('click',function(e){if(e.target===sheet)sheet.hidden=true});
document.addEventListener('keydown',function(e){if(e.key==='Escape')sheet.hidden=true});
document.getElementById('asstForm').addEventListener('submit',function(e){e.preventDefault();var t=inp.value.trim();if(t)send(t)});
var bar=document.getElementById('asstBar'),pn=document.getElementById('adminPanel');function sync(){bar.hidden=pn.hidden;if(pn.hidden)sheet.hidden=true}
new MutationObserver(sync).observe(pn,{attributes:true,attributeFilter:['hidden']});sync();window.homeRender();
setInterval(function(){if(document.hidden||pn.hidden)return;try{load();loadAudit()}catch(e){}},30000);
})();

/* المشتركون والوصول المبكر */
const membersApi=apiBase+'/api/admin/members';
$('loadDeletionRequests').addEventListener('click',async function(){
  const button=$('loadDeletionRequests'),list=$('deletionRequestsList');
  list.replaceChildren();
  button.disabled=true;
  try{
    const result=await request('/api/admin/account-deletions');
    status('deletionInboxStatus',result.items.length?'طلبات بانتظار المراجعة.':'لا توجد طلبات مسجلة.');
    for(const item of result.items){const row=document.createElement('li');row.textContent='الحساب: '+item.userId+' | المرجع: '+item.reference+' | '+item.requestedAt;list.append(row)}
  }catch(e){status('deletionInboxStatus',e.message,true)}finally{button.disabled=false}
});
const memberSubApi=apiBase+'/api/admin/members/subscription';
const earlyApi=apiBase+'/api/admin/early-access';
const paidBooksApi='/api/admin/books';
async function openBookGrant(item,button){
  button.disabled=true;
  const dialog=$('bookGrantDialog'), select=$('bookGrantSelect');
  try{
    const result=await request(paidBooksApi);
    if(!result.items?.length){status('memberStatus','لا توجد كتب مهيأة للمنح.',true);return}
    select.replaceChildren();
    for(const book of result.items){const option=document.createElement('option');option.value=book.id;option.textContent=book.title;select.append(option)}
    $('bookGrantUser').textContent=item.email||item.id;
    $('bookGrantStatus').textContent='';
    dialog.returnValue='';
    dialog.showModal();
    await new Promise(resolve=>dialog.addEventListener('close',resolve,{once:true}));
    if(dialog.returnValue!=='grant')return;
    const saved=await request(paidBooksApi+'/grant',{method:'POST',body:JSON.stringify({userId:item.id,bookId:select.value,confirmed:true})});
    status('memberStatus',saved.alreadyGranted?'الكتاب مفتوح لهذا الحساب بالفعل.':'تم فتح الكتاب للحساب المحدد.');
  }catch(error){status('memberStatus',error.message,true)}finally{button.disabled=false}
}
const SUB_STATUS={none:'غير مشترك',pending:'قيد المراجعة',active:'مشترك نشط',canceled:'موقوف',expired:'منتهٍ'};
function memberWhen(value){if(!value)return '';const d=new Date(value);if(isNaN(d.getTime()))return '';try{return d.toLocaleDateString('ar-EG',{day:'numeric',month:'long',year:'numeric'})}catch(e){return String(value).slice(0,10)}}
function renderMembers(items){const list=$('memberList');list.textContent='';if(!items.length){const li=document.createElement('li');li.textContent='لا نتائج مطابقة.';list.appendChild(li);return}
items.forEach(function(item){const li=document.createElement('li');const left=document.createElement('span');const mail=document.createElement('span');mail.className='sup-mail';mail.textContent=item.email||item.id;left.appendChild(mail);if(item.active){const badge=document.createElement('span');badge.className='sup-me';badge.textContent='مشترك';left.appendChild(badge)}const state=document.createElement('span');state.className='sup-when';state.textContent=(SUB_STATUS[item.status]||item.status||'')+(item.current_period_end?(' حتى '+memberWhen(item.current_period_end)):'');left.appendChild(document.createElement('br'));left.appendChild(state);li.appendChild(left);const toggle=document.createElement('button');toggle.type='button';toggle.className=item.active?'remove':'primary';toggle.textContent=item.active?'إيقاف':'تفعيل';toggle.addEventListener('click',function(){setMemberSubscription(item,toggle)});li.appendChild(toggle);const grant=document.createElement('button');grant.type='button';grant.textContent='افتح كتابًا';grant.addEventListener('click',()=>openBookGrant(item,grant));li.appendChild(grant);list.appendChild(li)})}
async function loadMembers(){try{const query=$('memberSearch').value.trim();const result=await request(membersApi+(query?('?query='+encodeURIComponent(query)):''));renderMembers(result.items||[]);status('memberStatus',result.ready?('المشتركون النشطون: '+(result.active||0)+' من '+(result.total||0)+' حسابًا مطابقًا.'):'')}catch(error){status('memberStatus',error.message,true)}}
async function setMemberSubscription(item,button){if(!item.email){status('memberStatus','هذا الحساب بلا بريد مسجل، فلا يمكن تفعيله من هنا.',true);return}const action=item.active?'deactivate':'activate';const days=Math.min(Math.max(parseInt($('memberDays').value,10)||30,1),366);button.disabled=true;try{const result=await request(memberSubApi,{method:'POST',body:JSON.stringify({email:item.email,action:action,days:days})});status('memberStatus',(action==='activate'?'فُعّل اشتراك ':'أُوقف اشتراك ')+((result.item&&result.item.email)||item.email)+'.');await loadMembers();loadAudit()}catch(error){status('memberStatus',error.message,true)}finally{button.disabled=false}}
$('memberForm').addEventListener('submit',async function(event){event.preventDefault();const email=$('memberEmail').value.trim();if(!email)return;const days=Math.min(Math.max(parseInt($('memberDays').value,10)||30,1),366);$('activateMemberBtn').disabled=true;try{const result=await request(memberSubApi,{method:'POST',body:JSON.stringify({email:email,action:'activate',days:days})});status('memberStatus','فُعّل اشتراك '+((result.item&&result.item.email)||email)+' لمدة '+days+' يومًا.');$('memberForm').reset();await loadMembers();loadAudit()}catch(error){status('memberStatus',error.message,true)}finally{$('activateMemberBtn').disabled=false}});
$('memberSearch').addEventListener('input',function(){clearTimeout(window.__memberTimer);window.__memberTimer=setTimeout(loadMembers,300)});
function renderEarly(items){const list=$('earlyList');list.textContent='';if(!items.length){const li=document.createElement('li');li.textContent='لا مواد وصول مبكر بعد.';list.appendChild(li);return}
items.forEach(function(item){const li=document.createElement('li');const left=document.createElement('span');const name=document.createElement('span');name.className='sup-mail';name.textContent=item.title||'';left.appendChild(name);const when=document.createElement('span');when.className='sup-when';when.textContent=item.available_at?('للعامة في '+memberWhen(item.available_at)):'مفتوحة للمشتركين الآن';left.appendChild(document.createElement('br'));left.appendChild(when);li.appendChild(left);const remove=document.createElement('button');remove.type='button';remove.className='remove';remove.textContent='حذف';remove.addEventListener('click',function(){removeEarly(item)});li.appendChild(remove);list.appendChild(li)})}
async function loadEarly(){try{const result=await request(earlyApi);renderEarly(result.items||[])}catch(error){status('earlyStatus',error.message,true)}}
async function removeEarly(item){if(!window.confirm('حذف «'+(item.title||'')+'» من الوصول المبكر؟'))return;try{await request(earlyApi+'/'+item.id,{method:'DELETE'});status('earlyStatus','حُذفت المادة.');await loadEarly()}catch(error){status('earlyStatus',error.message,true)}}
$('earlyForm').addEventListener('submit',async function(event){event.preventDefault();const title=$('earlyTitle').value.trim();if(!title)return;$('earlySaveBtn').disabled=true;try{const when=$('earlyWhen').value;const payload={title:title,url:$('earlyUrl').value.trim()||null,kind:$('earlyKind').value,available_at:when?new Date(when).toISOString():null};await request(earlyApi,{method:'POST',body:JSON.stringify(payload)});status('earlyStatus','أُضيفت المادة للمشتركين.');$('earlyForm').reset();await loadEarly();loadAudit()}catch(error){status('earlyStatus',error.message,true)}finally{$('earlySaveBtn').disabled=false}});

(function(){var KEY='adminTab',TABS=['home','lectures','library','add','supervisors','members','assistant','qa','daily','forum','audit','stats'],nav=document.getElementById('adminTabs');
function saved(){try{var v=localStorage.getItem(KEY);return TABS.indexOf(v)>-1?v:'home'}catch(e){return 'home'}}
function setTab(name,focus){if(TABS.indexOf(name)<0)name='home';document.body.setAttribute('data-active-tab',name);nav.querySelectorAll('[data-tab]').forEach(function(b){var on=b.getAttribute('data-tab')===name;b.setAttribute('aria-selected',on?'true':'false');b.tabIndex=on?0:-1});try{localStorage.setItem(KEY,name)}catch(e){}if(focus){var p=document.querySelector('[data-tabpanel="'+name+'"]');if(p&&p.scrollIntoView)p.scrollIntoView({block:'start'})}}
nav.addEventListener('click',function(e){var b=e.target.closest('[data-tab]');if(b)setTab(b.getAttribute('data-tab'),true)});
document.getElementById('tabExitBtn').addEventListener('click',function(){document.getElementById('logoutBtn').click()});
var panel=document.getElementById('adminPanel');function sync(){nav.hidden=panel.hidden}
new MutationObserver(sync).observe(panel,{attributes:true,attributeFilter:['hidden']});sync();setTab(saved(),false);
var original=fillForm;fillForm=function(item){original(item);setTab('add',true)};window.ahlAdminSetTab=setTab})();

/* أسئلة المساعد: آخر الأسئلة، وفلتر «جاوب بالبحث بس» و«اللي مردّش». */
let assistantFilter='all';
function assistantRow(item){
  const li=document.createElement('li');
  const q=document.createElement('p');q.className='audit-action';q.textContent=item.question;
  const meta=document.createElement('span');meta.className='muted';
  const when=new Date(item.ts||0).toLocaleString('ar-EG');
  const how=item.aiUsed?'صاغها الموديل':'مواد بلا صياغة';
  meta.textContent=[when,item.mode,how,item.model||'',item.sources+' مصدر',item.answerLen+' حرف',item.bad?'سيء ×'+item.bad:''].filter(Boolean).join(' · ');
  li.append(q,meta);
  return li;
}
async function loadAssistantQuestions(){
  const list=$('assistantList'),box=$('assistantStatus');
  list.textContent='';
  box.textContent='جارٍ التحميل…';
  try{
    const result=await request(apiBase+'/api/admin/assistant/questions?limit=50&filter='+assistantFilter);
    const items=result.items||[];
    box.textContent=items.length?('آخر '+items.length+' سؤال من إجمالي '+(result.total||items.length)+'.'):'لا توجد أسئلة مسجّلة بعد.';
    items.forEach(item=>list.append(assistantRow(item)));
  }catch(error){box.textContent=error.message;box.classList.add('error')}
}
function assistantSetFilter(name){
  assistantFilter=name;
  [['all','assistantFilterAll'],['search','assistantFilterSearch'],['notfound','assistantFilterNotFound']].forEach(function(pair){
    const el=$(pair[1]);if(el)el.setAttribute('aria-pressed',pair[0]===name?'true':'false');
  });
  loadAssistantQuestions();
}
['all','search','notfound'].forEach(function(name){
  const id={all:'assistantFilterAll',search:'assistantFilterSearch',notfound:'assistantFilterNotFound'}[name];
  const el=$(id);if(el)el.addEventListener('click',function(){assistantSetFilter(name)});
});

/* المكتبة: فهرس التخزين — فحص أولًا (ما بيكتبش حاجة)، وبعدين إعادة بناء بموافقة صريحة.
   الراوت نفسه (/api/admin/library/rebuild) لصاحب الحساب فقط، وبياخد نسخة احتياطية قبل الكتابة. */
const libraryApi=apiBase+'/api/admin/library/rebuild';
let libraryPlan=null;
let libraryBusy=false;
function librarySay(message,error){const box=$('libraryState');box.textContent=message;box.classList.toggle('error',!!error)}
function libraryCount(value){return new Intl.NumberFormat('ar-EG').format(Number(value)||0)}
function libraryRows(report){
  return [
    ['عناصر الفهرس قبل الفحص',libraryCount(report.before)],
    ['عناصر الفهرس بعد البناء',libraryCount(report.after)],
    ['ملفات موجودة في التخزين',libraryCount(report.storedObjects)],
    ['ترجع بعنوانها وحالتها (نسخة احتياطية)',libraryCount(report.restoredFromBackup)],
    ['تتضاف من التخزين',libraryCount(report.recovered)],
    ['ملفات متجاهلة (خارج ترتيب المكتبة)',libraryCount(report.skipped)],
    ['النسخة الاحتياطية المستخدمة',report.backupSource||'مفيش نسخة احتياطية غير فاضية']
  ];
}
function renderLibraryReport(report){
  const host=$('libraryReport');host.textContent='';
  libraryRows(report).forEach(function(pair){
    const term=document.createElement('dt');term.textContent=pair[0];
    const value=document.createElement('dd');value.textContent=pair[1];
    host.append(term,value);
  });
  if(report.addedSample&&report.addedSample.length){
    const term=document.createElement('dt');term.textContent='أول العناصر';
    const value=document.createElement('dd');const list=document.createElement('ul');
    report.addedSample.forEach(function(item){
      const li=document.createElement('li');
      li.textContent=(item.title||'بلا عنوان')+(item.status==='approved'?' — هيتنشر':' — هيفضل مستخبي لحد المراجعة');
      list.append(li);
    });
    value.append(list);host.append(term,value);
  }
  host.hidden=false;
}
function libraryQuery(dryRun){
  const publish=$('libraryPublish').checked?'&status=approved':'';
  return libraryApi+'?dryRun='+(dryRun?'1':'0')+publish;
}
async function libraryCheck(){
  if(libraryBusy)return;
  libraryBusy=true;
  const check=$('libraryCheckBtn'),rebuild=$('libraryRebuildBtn');
  check.disabled=true;rebuild.disabled=true;libraryPlan=null;
  librarySay('جارٍ فحص فهرس المكتبة والتخزين…');
  try{
    const report=await request(libraryQuery(true),{method:'POST'});
    renderLibraryReport(report);
    if(!report.planValid){librarySay('الخطة الناتجة ما تصلحش للكتابة: '+libraryCount(report.invalidItems)+' عنصر مرفوض و'+libraryCount((report.introducedDuplicates||[]).length)+' معرّف مكرر. ما اتحفظش حاجة.',true);return}
    if(report.truncated){librarySay('قراءة التخزين ما كملتش (قائمة مقطوعة)، فمش هنكتب حاجة. أعد الفحص بعد شوية.',true);return}
    if(!report.after){librarySay('التخزين نفسه فاضي: مفيش ملفات نبني منها المكتبة.',true);return}
    libraryPlan=report;rebuild.disabled=false;
    librarySay(report.before
      ?'الفهرس فيه '+libraryCount(report.before)+' عنصر، والخطة توصلهم لـ '+libraryCount(report.after)+'. راجع الأرقام والعناوين، وبعدين اضغط «أعد بناء الفهرس».'
      :'الفهرس فاضي دلوقتي، وفي التخزين '+libraryCount(report.storedObjects)+' ملف. الضغطة هتبني الفهرس من '+libraryCount(report.after)+' عنصر.');
  }catch(error){librarySay(error.message,true)}finally{check.disabled=false;libraryBusy=false}
}
async function libraryRebuild(){
  if(libraryBusy||!libraryPlan)return;
  const publish=$('libraryPublish').checked;
  const total=libraryCount(libraryPlan.after);
  const question=publish
    ?'هيتكتب فهرس فيه '+total+' عنصر، وكل ملف مش في الفهرس هيتنشر للزوار على طول من غير مراجعة. تكمل؟'
    :'هيتكتب فهرس فيه '+total+' عنصر بحالة «مراجعة»، ومش هيظهروا للزوار لحد ما تنشرهم. تكمل؟';
  if(!window.confirm(question))return;
  libraryBusy=true;
  const check=$('libraryCheckBtn'),rebuild=$('libraryRebuildBtn');
  check.disabled=true;rebuild.disabled=true;
  librarySay('جارٍ إعادة بناء الفهرس…');
  try{
    const report=await request(libraryQuery(false),{method:'POST'});
    renderLibraryReport(report);
    libraryPlan=null;
    if(report.wrote){
      librarySay('اتبنى الفهرس: '+libraryCount(report.after)+' عنصر'+(publish?' منشور على الموقع.':' بحالة مراجعة، مش ظاهر للزوار لحد ما تنشره.')+' افتح المكتبة على الموقع للتأكد.');
    }else{
      librarySay(report.unchanged?'الفهرس فيه كل الملفات بالفعل؛ ما اتغيّرش حاجة.':'ما اتحفظش حاجة. راجع الرسالة اللي فوق.',true);
    }
  }catch(error){librarySay(error.message,true)}finally{check.disabled=false;libraryBusy=false}
}
$('libraryCheckBtn').addEventListener('click',libraryCheck);
$('libraryRebuildBtn').addEventListener('click',libraryRebuild);


/* ---------- المنتدى: الإبلاغات، الأدوار، وإدارة الموضوع ---------- */

const forumApi = apiBase + '/api/forum';
function forumStatus(message, error) { status('forumStatusMessage', message, error); }

function forumItem(title, meta, actions) {
  const article = document.createElement('article');
  article.className = 'item';
  const content = document.createElement('div');
  const h = document.createElement('h3');
  h.textContent = title;
  const p = document.createElement('p');
  p.textContent = meta;
  content.append(h, p);
  const box = document.createElement('div');
  box.className = 'actions';
  actions.forEach(function (button) { box.append(button); });
  article.append(content, box);
  return article;
}

function forumButton(label, cls, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  if (cls) button.className = cls;
  button.textContent = label;
  button.onclick = onClick;
  return button;
}

async function forumResolve(id, next) {
  try {
    await request(forumApi + '/reports/' + id, { method: 'PATCH', body: JSON.stringify({ status: next }) });
    forumStatus(next === 'resolved' ? 'أُغلق الإبلاغ.' : 'رُفض الإبلاغ.');
    await loadForumReports();
  } catch (error) { forumStatus(error.message, true); }
}

function renderForumReports(items) {
  const host = $('forumReports');
  host.textContent = '';
  if (!items.length) { host.textContent = 'لا إبلاغات مفتوحة.'; return; }
  items.forEach(function (item) {
    const when = item.created_at ? new Date(item.created_at).toLocaleString('ar-EG') : '';
    const what = item.target_type === 'topic' ? 'موضوع' : 'رد';
    const open = forumButton('افتح', '', function () {
      window.open('/v3/forum#/t/' + item.topic_id, '_blank', 'noopener');
    });
    const resolve = forumButton('حلّ', 'pub', function () { forumResolve(item.id, 'resolved'); });
    const dismiss = forumButton('رفض', 'danger', function () { forumResolve(item.id, 'dismissed'); });
    host.append(forumItem('إبلاغ عن ' + what, item.reason + ' · ' + when, [open, resolve, dismiss]));
  });
}

async function loadForumReports() {
  try {
    const result = await request(forumApi + '/reports?status=open');
    renderForumReports(result.items || []);
  } catch (error) { forumStatus(error.message, true); }
}

function renderForumProfiles(items) {
  const host = $('forumProfiles');
  host.textContent = '';
  if (!items.length) { host.textContent = 'لا أعضاء بأدوار خاصة بعد.'; return; }
  const labels = { member: 'عضو', debater: 'محاور', editor: 'محرر' };
  items.forEach(function (item) {
    host.append(forumItem(item.display_name || 'عضو', 'الدور: ' + (labels[item.role] || item.role), []));
  });
}

async function loadForumProfiles() {
  try {
    const result = await request(forumApi + '/admin/profiles');
    renderForumProfiles(result.items || []);
  } catch (error) { forumStatus(error.message, true); }
}

async function loadForum() {
  await loadForumReports();
  await loadForumProfiles();
}

async function forumModerate(id, body) {
  try {
    await request(forumApi + '/topics/' + id + '/moderation', { method: 'POST', body: JSON.stringify(body) });
    forumStatus('تم تحديث الموضوع.');
    document.getElementById('forumTopicFind').click();
  } catch (error) { forumStatus(error.message, true); }
}

function renderForumTopics(items) {
  const host = $('forumTopicResults');
  host.textContent = '';
  if (!items.length) { host.textContent = 'لا مواضيع مطابقة.'; return; }
  items.forEach(function (topic) {
    const flags = [topic.status === 'pending' ? 'بانتظار الاعتماد' : '', topic.pinned ? 'مثبت' : '', topic.locked ? 'مقفل' : ''].filter(Boolean).join(' · ');
    const meta = (topic.authorName || '') + ' · ' + (topic.replyCount || 0) + ' رد' + (flags ? ' · ' + flags : '');
    const open = forumButton('افتح', '', function () { window.open('/v3/forum#/t/' + topic.id, '_blank', 'noopener'); });
    const pin = forumButton(topic.pinned ? 'إلغاء التثبيت' : 'تثبيت', '', function () { forumModerate(topic.id, { pinned: !topic.pinned }); });
    const lock = forumButton(topic.locked ? 'فتح' : 'قفل', '', function () { forumModerate(topic.id, { locked: !topic.locked }); });
    const remove = forumButton('حذف', 'danger', async function () {
      if (!window.confirm('حذف الموضوع وردوده نهائيًا؟')) return;
      try {
        await request(forumApi + '/topics/' + topic.id, { method: 'DELETE' });
        forumStatus('حُذف الموضوع.');
        document.getElementById('forumTopicFind').click();
      } catch (error) { forumStatus(error.message, true); }
    });
    const approve = topic.status === 'pending'
      ? [forumButton('اعتماد النشر', 'pub', function () { forumModerate(topic.id, { status: 'published' }); })]
      : [];
    host.append(forumItem(topic.title, meta, [open].concat(approve, [pin, lock, remove])));
  });
}

async function forumFindTopics() {
  const term = ($('forumTopicSearch').value || '').trim();
  if (term.length < 2) { forumStatus('اكتب كلمتين على الأقل للبحث.', true); return; }
  try {
    const result = await request(forumApi + '/search?q=' + encodeURIComponent(term));
    renderForumTopics(result.items || []);
  } catch (error) { forumStatus(error.message, true); }
}

document.getElementById('forumTopicFind').onclick = forumFindTopics;
document.getElementById('forumRoleForm').addEventListener('submit', async function (event) {
  event.preventDefault();
  const email = $('forumRoleEmail').value.trim();
  const role = $('forumRole').value;
  $('forumRoleSave').disabled = true;
  try {
    const result = await request(forumApi + '/admin/profiles', { method: 'POST', body: JSON.stringify({ email: email, role: role }) });
    forumStatus('دور «' + (result.displayName || email) + '» صار: ' + ({ member: 'عضو', debater: 'محاور', editor: 'محرر' }[role] || role) + '.');
    $('forumRoleEmail').value = '';
    await loadForumProfiles();
  } catch (error) { forumStatus(error.message, true); }
  finally { $('forumRoleSave').disabled = false; }
});
