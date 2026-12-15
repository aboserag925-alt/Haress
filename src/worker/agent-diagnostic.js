// Owner-approved, short-lived tickets for fixed read-only local checks. No arbitrary command or automatic delivery.
import {jsonResponse,readJsonBody,isOwner} from './admin-api.js';
const encoder=new TextEncoder();
const kinds=new Set(['research-check','creative-check']);
export function diagnosticsAvailable(user,env){return Boolean(isOwner(user,env)&&env?.CENTER_DIAGNOSTICS_ENABLED==='true'&&typeof env.CENTER_DIAGNOSTIC_KEY==='string'&&env.CENTER_DIAGNOSTIC_KEY.length>=32);}
export async function diagnosticTicket(request,user,env){
 if(request.method!=='POST')return jsonResponse(405,{error:'Method not allowed'});
 if(!isOwner(user,env))return jsonResponse(403,{error:'لصاحب الموقع فقط.'});
 const secret=env?.CENTER_DIAGNOSTIC_KEY;
 if(env?.CENTER_DIAGNOSTICS_ENABLED!=='true'||typeof secret!=='string'||secret.length<32)return jsonResponse(503,{error:'مسار الفحص المحلي غير مفعّل.'});
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))return jsonResponse(415,{error:'JSON required'});
 let input;try{input=await readJsonBody(request,1024,'طلب كبير');}catch(e){return jsonResponse(e.statusCode||400,{error:'Invalid request'});}
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='confirm,kind'||input.confirm!==true||!kinds.has(input.kind))return jsonResponse(400,{error:'فحص محدد وموافقة صريحة مطلوبان.'});
 const now=Date.now();
 const payload=JSON.stringify({v:1,id:crypto.randomUUID().replaceAll('-',''),kind:input.kind,issuedAt:now,expiresAt:now+300000});
 const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const signature=Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(payload))),b=>b.toString(16).padStart(2,'0')).join('');
 return jsonResponse(201,{ticket:{payload,signature},delivery:'manual_import_required'});
}
