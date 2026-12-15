/* Extracted from index.html so the page needs no inline script (CSP without unsafe-inline). */
function toggleSiteMenu(){
  const menu=document.getElementById('mobileSiteMenu');
  const button=document.querySelector('.mobile-menu-toggle');
  if(!menu||!button)return;
  const opening=menu.hidden;
  menu.hidden=!opening;
  button.setAttribute('aria-expanded',String(opening));
  button.setAttribute('aria-label',opening?'إغلاق قائمة التنقل':'فتح قائمة التنقل');
}
function closeSiteMenu(){
  const menu=document.getElementById('mobileSiteMenu');
  const button=document.querySelector('.mobile-menu-toggle');
  if(menu)menu.hidden=true;
  if(button){button.setAttribute('aria-expanded','false');button.setAttribute('aria-label','فتح قائمة التنقل');}
}
document.addEventListener('keydown',event=>{if(event.key==='Escape')closeSiteMenu();});
