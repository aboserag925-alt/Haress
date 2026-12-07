(function () {
  'use strict';
  const form = document.getElementById('deletionForm');
  if (!form) return;
  const signIn = document.getElementById('deletionSignIn');
  const status = document.getElementById('deletionStatus');
  const submit = document.getElementById('deletionSubmit');
  const confirmed = document.getElementById('deletionConfirmed');
  const endpoint='/api/member/account-deletion';
  let revision = 0;
  async function api(method) {
    const token = await window.ahlAuth?.getAccessToken();
    if (!token) return null;
    const options={method,headers:{Authorization:'Bearer '+token},credentials:'omit',cache:'no-store',redirect:'error'};
    if (method==='POST') {
      options.headers['Content-Type']='application/json';
      options.body=JSON.stringify({ confirmed:true });
    }
    const response=await fetch(endpoint,options);
    if (response.status===401) return null;
    if (!response.ok) throw new Error('تعذّر الوصول إلى خدمة طلب الحذف الآن.');
    return response.json();
  }
  function paint(result) {
    if (!result) {form.hidden=true;signIn.hidden=false;status.textContent='سجّل الدخول لإرسال الطلب.';return;}
    signIn.hidden=true;
    if (result.status==='pending' && typeof result.reference==='string') {
      form.hidden=true;
      status.textContent='طلب الحذف مسجّل للمراجعة. المرجع: '+result.reference+'. لم يُحذف الحساب بعد.';
      return;
    }
    if (result.status!=='none') throw new Error('لم نتأكد من حالة الطلب.');
    form.hidden=false;
    confirmed.checked=false;
    status.textContent='';
  }
  async function refresh(info) {
    const current=++revision;
    form.hidden=true;
    if (!info?.user) {paint(null);return;}
    signIn.hidden=true;
    status.textContent='جارٍ التحقق من حالة الطلب…';
    try { const state=await api('GET');if(current===revision)paint(state); }
    catch(e) {if(current===revision)status.textContent=e.message;}
  }
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if (!confirmed.checked || submit.disabled) return;
    const current=revision;
    submit.disabled=true;
    try {
      const state=await api('POST');
      if(current===revision) {
        if(state?.status==='pending') paint(state);
        else if(!state) paint(null);
        else throw new Error('لم يتأكد حفظ الطلب.');
      }
    } catch {
      if(current===revision)status.textContent='لم يتأكد استلام الطلب. أعد المحاولة أو استخدم رابط الدعم.';
    } finally {submit.disabled=false;}
  });
  if (typeof window.ahlAuth?.init === 'function') {
    // Do not make a Supabase request inside its synchronous auth callback.
    window.ahlAuth.init(info=>setTimeout(()=>refresh(info),0));
  } else paint(null);
})();
