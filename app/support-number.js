/* Extracted from app/index.html so the page needs no inline script (CSP without unsafe-inline). */
window.copySupportNumber = async function(button) {
  var number = button && button.getAttribute('data-support-number');
  if (!number) return;
  var feedback = button.parentElement && button.parentElement.parentElement.querySelector('.copy-feedback');
  try {
    if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(number);
    else {
      var field = document.createElement('textarea'); field.value = number; field.setAttribute('readonly', '');
      field.style.position = 'fixed'; field.style.opacity = '0'; document.body.appendChild(field); field.select();
      var copied = document.execCommand('copy'); field.remove(); if (!copied) throw new Error('copy-unavailable');
    }
    if (feedback) feedback.textContent = 'تم نسخ رقم إنستا باي.';
    button.textContent = 'تم النسخ';
  } catch (error) {
    if (feedback) feedback.textContent = 'تعذر النسخ تلقائيًا؛ يمكنك تحديد الرقم ونسخه يدويًا.';
  }
};
