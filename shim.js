/* «Рейс» standalone: вход, база Supabase и замена claude.use(). */
(()=>{
const C=window.REYS_CFG||{};
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sb=window.supabase.createClient(C.url,C.key,{auth:{persistSession:true,autoRefreshToken:true}});
let me=null,role=null,org=null,plat=null,isSuper=false,orgs=[],okReady,ready=new Promise(r=>okReady=r),profiles=[];
const colOf=p=>p.split('/').slice(0,-1).join('/'),idOf=p=>p.split('/').pop();
const meta={fromCache:false,hasPendingWrites:false};
const snap=r=>({id:idOf(r.path),exists:true,data:()=>r.data,metadata:meta});
const none=p=>({id:idOf(p),exists:false,data:()=>undefined,metadata:meta});
const cache={},lis={},dl={};
function emit(col){const m=cache[col]||{};const docs=Object.values(m).sort((a,b)=>a.path<b.path?-1:1).map(snap);
 (lis[col]||new Set).forEach(f=>{try{f({docs,size:docs.length,empty:!docs.length,metadata:meta,docChanges:()=>[]})}catch(e){console.error(e)}});
 for(const p in dl)if(colOf(p)===col){const r=m[p];dl[p].forEach(f=>{try{f(r?snap(r):none(p))}catch(e){console.error(e)}})}}
const err=e=>{const m=String(e?.message||e||'');const code=e?.code==='42501'||/row-level security|permission/i.test(m)?'invalid_argument':'unavailable';const x=new Error(m);x.code=code;return x};
async function load(col){let all=[],from=0;for(;;){const{data,error}=await sb.from('docs').select('path,col,data').eq('col',col).range(from,from+999);if(error)throw err(error);all=all.concat(data);if(data.length<1000)break;from+=1000}
 const m={};for(const r of all)m[r.path]=r;cache[col]=m;emit(col)}
let chan=null;
function realtime(){if(chan)return;chan=sb.channel('docs-'+(org?.id||'all')).on('postgres_changes',{event:'*',schema:'public',table:'docs',...(org?{filter:'org=eq.'+org.id}:{})},pl=>{
  const r=pl.new&&pl.new.path?pl.new:null,o=pl.old||{};if(org&&((r&&r.org&&r.org!==org.id)||(!r&&o.org&&o.org!==org.id)))return;const col=(r&&r.col)||o.col||colOf(r?.path||o.path||'');if(!cache[col])return;
  if(pl.eventType==='DELETE')delete cache[col][o.path];else cache[col][r.path]={path:r.path,col:r.col,data:r.data};emit(col)})
 .subscribe(st=>{if(st==='SUBSCRIBED')reloadAll()})}
function reloadAll(){for(const c in cache)load(c).catch(()=>{})}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&me)reloadAll()});
window.addEventListener('online',()=>{if(me)reloadAll()});
const ensure=col=>{if(!cache[col]&&!ensure[col]){ensure[col]=load(col).catch(()=>{}).finally(()=>delete ensure[col])}realtime()};
const local=(p,d)=>{const col=colOf(p);if(!cache[col])return;if(d===null)delete cache[col][p];else cache[col][p]={path:p,col,data:d};emit(col)};
const deep=(a,b)=>{if(a&&b&&typeof a==='object'&&typeof b==='object'&&!Array.isArray(a)&&!Array.isArray(b)){const o={...a};for(const k in b)o[k]=deep(a[k],b[k]);return o}return b};
const db={
 collection(c){return{onSnapshot(next,onErr){(lis[c]||=new Set).add(next);if(cache[c])setTimeout(()=>emit(c));else load(c).catch(e=>onErr&&onErr(err(e)));realtime();return()=>lis[c].delete(next)}}},
 doc(p){const col=colOf(p);return{id:idOf(p),path:p,
  async get(){if(cache[col]){const r=cache[col][p];return r?snap(r):none(p)}const{data,error}=await sb.from('docs').select('path,col,data').eq('path',p).maybeSingle();if(error)throw err(error);return data?snap(data):none(p)},
  async set(d){const prev=cache[col]?.[p];local(p,d);const{error}=await sb.from('docs').upsert({path:p,col,data:d,updated_at:new Date().toISOString()},{onConflict:'org,path'});if(error){local(p,prev?prev.data:null);throw err(error)}},
  async update(d){const prev=cache[col]?.[p];if(prev)local(p,deep(prev.data,d));const{error}=await sb.rpc('merge_doc',{p,c:col,patch:d});if(error){if(prev)local(p,prev.data);throw err(error)}},
  async delete(){const prev=cache[col]?.[p];local(p,null);const{error}=await sb.from('docs').delete().eq('path',p);if(error){if(prev)local(p,prev.data);throw err(error)}},
  onSnapshot(next){(dl[p]||=new Set).add(next);ensure(col);if(cache[col])setTimeout(()=>{const r=cache[col][p];next(r?snap(r):none(p))});return()=>dl[p].delete(next)}}}};
const user={canEdit:async()=>role==='admin',isOwner:async()=>role==='admin',can:async()=>role==='admin'||role==='driver',id:async()=>me?.id||null,me:async()=>({id:me?.id,name:me?.email||''})};
const downloads={async save({filename,data}){const b=data instanceof Blob?data:new Blob([data]);const u=URL.createObjectURL(b);const a=document.createElement('a');a.href=u;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),4000);return{status:'saved'}}};
window.claude={use:async n=>{await ready;return n==='db'?db:n==='user'?user:n==='downloads'?downloads:null}};
/* ---- подписка, доступ, панель владельца ---- */
const DAY=864e5,fmtD=t=>new Date(t).toLocaleDateString('ru-RU',{day:'numeric',month:'long',year:'numeric'}),money=n=>Math.round(+n||0).toLocaleString('ru-RU')+' ₸';
const PL={trial:'Пробный период',month:'Помесячно',year:'На год',own:'Своя компания',free:'Бесплатно'};
const note=t=>{const e=$('toast');if(!e)return;e.textContent=t;e.classList.add('on');clearTimeout(note.t);note.t=setTimeout(()=>e.classList.remove('on'),3500)};
const daysLeft=o=>Math.ceil((new Date(o.paid_until)-Date.now())/DAY);
function sub(){if(!org)return{ok:true,own:true};const left=daysLeft(org);return{left,ok:!org.blocked&&left>0,blocked:org.blocked,trial:org.plan==='trial',own:org.plan==='own'||org.plan==='free'}}
const drivers=()=>profiles.filter(p=>p.role==='driver').length;
const joinLink=()=>location.origin+location.pathname+'?code='+(org?.code||'');
const waHref=t=>plat?.wa?`https://wa.me/${String(plat.wa).replace(/\D/g,'')}?text=${encodeURIComponent(t)}`:'';
window.reysDenyMsg=()=>{const s=sub();return s.ok?'':role==='admin'?'Подписка закончилась: запись остановлена. Оплатите в Настройках → «Подписка».':'Подписка компании закончилась. Сообщите в офис.'};
function bar(){let el=$('subBar');const s=sub();let h='';
 if(org&&!s.own){if(!s.ok)h=role==='admin'?`<b>${s.blocked?'Доступ приостановлен.':'Подписка закончилась.'}</b> Данные можно смотреть и выгружать, новые записи не сохраняются. <button class="ib" data-sub="open">Оплатить</button>`:'<b>Подписка компании закончилась.</b> Новые визиты не сохранятся — сообщите в офис.';
  else if(role==='admin'&&s.left<=(s.trial?14:5))h=`${s.trial?'Пробный период':'Подписка'}: осталось ${s.left} дн., до ${fmtD(org.paid_until)} <button class="ib" data-sub="open">${s.trial?'Тарифы и оплата':'Продлить'}</button>`}
 if(!h){el&&el.remove();return}
 if(!el){el=document.createElement('div');el.id='subBar';el.className='warn';el.style.cssText='margin:0;border-radius:0;padding:6px max(16px,3vw);padding-top:max(6px,env(safe-area-inset-top))';document.body.prepend(el)}
 el.innerHTML=h}
async function loadProfiles(){if(role!=='admin')return;const{data}=await sb.from('profiles').select('id,email,role,created_at').order('created_at');profiles=data||[];window.reysRerender&&window.reysRerender()}
async function loadOrg(){if(!org)return;const[{data:o},{data:p}]=await Promise.all([sb.from('orgs').select('*').eq('id',org.id).maybeSingle(),sb.from('platform').select('*').eq('id',1).maybeSingle()]);if(o)org=o;if(p)plat=p;bar();window.reysRerender&&window.reysRerender()}
async function loadOrgs(){if(!isSuper)return;const{data,error}=await sb.rpc('saas_orgs');if(!error)orgs=data||[];window.reysRerender&&window.reysRerender()}
const RL={pending:'ждёт разрешения',driver:'экспедитор',admin:'офис',off:'отключён'};
function subHTML(){if(!org)return'';const s=sub(),price=plat?.price||0,used=drivers();
 const st=s.own?'без срока':s.ok?`до ${fmtD(org.paid_until)} (осталось ${s.left} дн.)`:`<span class="tag">${s.blocked?'приостановлена':'закончилась '+fmtD(org.paid_until)}</span>`;
 const pay=s.own?'':`<div class="box"><b>Стоимость</b><br><span style="font-size:14px">${money(price)} в месяц за каждого экспедитора, офис бесплатно. Годовая оплата — 10 месяцев вместо 12.<br>Ваш тариф на ${org.seats} эксп.: <b>${money(price*org.seats)} в месяц</b> или <b>${money(price*org.seats*10)} в год</b>.</span><br><br><b>Как оплатить</b><br><span style="font-size:14px">${esc(plat?.pay_text||'')}</span>${plat?.wa?`<div style="margin-top:10px"><a class="btn" target="_blank" rel="noopener" href="${esc(waHref(`Здравствуйте! Хочу оплатить «Рейс». Компания: ${org.name}, код ${org.code}, экспедиторов: ${Math.max(used,1)}.`))}">Написать в WhatsApp</a></div>`:''}</div>`;
 return `<h3 id="subSec">Подписка</h3><div class="box"><div style="display:grid;gap:4px;font-size:15px"><div>Компания: <b>${esc(org.name)}</b></div><div>Тариф: <b>${esc(PL[org.plan]||org.plan)}</b>, ${st}</div><div>Экспедиторов: <b>${used}</b> из ${org.seats}${used>=org.seats&&!s.own?' — чтобы добавить ещё, напишите нам':''}</div></div>
 <div style="margin-top:12px;font-size:14px">Код компании для экспедиторов: <b style="font-size:20px;letter-spacing:.08em">${esc(org.code)}</b><br>Ссылка-приглашение: <span style="word-break:break-all">${esc(joinLink())}</span> <button class="ib" data-sub="copy">Скопировать</button></div>
 <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;align-items:flex-end"><div class="f"><label for="orgName">Название компании</label><input id="orgName" value="${esc(org.name)}"></div><div class="f"><label for="orgPhone">Телефон</label><input id="orgPhone" value="${esc(org.phone||'')}" inputmode="tel"></div><button class="btn alt" data-sub="saveorg">Сохранить</button></div></div>${pay}`}
function superHTML(){if(!isSuper)return'';const now=Date.now();const act=orgs.filter(o=>!o.blocked&&new Date(o.paid_until)>now);
 const paying=act.filter(o=>o.plan==='month'||o.plan==='year'),trial=act.filter(o=>o.plan==='trial'),mrr=paying.reduce((a,o)=>a+(plat?.price||0)*o.seats,0);
 const row=o=>{const l=daysLeft(o),sOk=!o.blocked&&l>0;return`<tr><td><b>${esc(o.name)}</b><br><span class="m" style="font-size:13px">${esc(o.admin_email||'')}${o.phone?' · '+esc(o.phone):''}<br>код ${esc(o.code)} · с ${new Date(o.created_at).toLocaleDateString('ru-RU')}</span></td><td>${esc(PL[o.plan]||o.plan)}<br>${o.plan==='own'||o.plan==='free'?'<span class="m">без срока</span>':sOk?`до ${new Date(o.paid_until).toLocaleDateString('ru-RU')} (${l} дн.)`:`<span class="tag">${o.blocked?'заблокирована':'истекла'}</span>`}</td><td>${o.drivers} / ${o.seats}<br><button class="ib" data-saas="${o.id}|seats|-1">−</button><button class="ib" data-saas="${o.id}|seats|1">+</button></td><td style="font-size:13px">${o.last_at?new Date(o.last_at).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'—'}<br>${o.docs} зап.</td><td style="white-space:nowrap"><button class="ib" data-saas="${o.id}|month|30">+1 мес</button><button class="ib" data-saas="${o.id}|year|365">+1 год</button><br><button class="ib" data-saas="${o.id}|trial|7">+7 дн. пробы</button><button class="ib" data-saas="${o.id}|block|${o.blocked?0:1}">${o.blocked?'Разблокировать':'Заблокировать'}</button></td></tr>`};
 return `<h3>Клиенты «Рейса» <span class="m" style="font-weight:400;font-size:13px">— видите только вы, владелец</span></h3><div class="kpis" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px">${[['Компаний',orgs.length],['Платят',paying.length],['На пробе',trial.length],['Доход в месяц',money(mrr)]].map(([l,v])=>`<div class="box" style="margin:0;min-width:130px"><span class="m" style="font-size:13px">${l}</span><br><b style="font-size:20px">${v}</b></div>`).join('')}</div>
 <div class="scroll"><table><thead><tr><th>Компания</th><th>Тариф</th><th>Эксп.</th><th>Активность</th><th></th></tr></thead><tbody>${orgs.map(row).join('')||'<tr><td colspan="5" class="m">Пока нет компаний</td></tr>'}</tbody></table></div>
 <div class="box" style="margin-top:12px"><b>Оплата для клиентов</b><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;align-items:flex-end"><div class="f"><label for="plPrice">Цена за экспедитора в месяц, ₸</label><input id="plPrice" type="number" min="0" value="${plat?.price||0}"></div><div class="f"><label for="plWa">WhatsApp для оплаты и поддержки</label><input id="plWa" inputmode="tel" placeholder="77001234567" value="${esc(plat?.wa||'')}"></div><div class="f"><label for="plTrial">Пробный период, дней</label><input id="plTrial" type="number" min="0" value="${plat?.trial_days||14}"></div></div><div class="f" style="margin-top:8px"><label for="plText">Как оплатить (клиенты видят в «Подписке»)</label><textarea id="plText" style="min-height:80px">${esc(plat?.pay_text||'')}</textarea></div><button class="btn" style="margin-top:8px" data-sub="saveplat">Сохранить</button></div>`}
const inviteHTML=()=>org?`<div class="box" style="margin-top:8px"><b>Пригласить экспедитора</b><br><span style="font-size:14px">Код компании: <b style="font-size:18px;letter-spacing:.08em">${esc(org.code)}</b> · ссылка: <span style="word-break:break-all">${esc(joinLink())}</span></span> <button class="ib" data-sub="copy">Скопировать ссылку</button></div>`:'';
window.reysAccessHTML=()=>role!=='admin'?'':`<h3>Доступ к приложению</h3>${inviteHTML()}<div class="scroll"><table><thead><tr><th>Почта</th><th>Роль</th><th></th></tr></thead><tbody>${profiles.map(p=>`<tr><td>${esc(p.email)}</td><td>${p.role==='pending'?'<span class="tag">ждёт разрешения</span>':esc(RL[p.role]||p.role)}</td><td style="white-space:nowrap">${p.id===me.id?'это вы':['driver','admin','off'].filter(r=>r!==p.role).map(r=>`<button class="ib" data-prole="${esc(p.id)}|${r}">${r==='driver'?'Экспедитор':r==='admin'?'Офис':'Отключить'}</button>`).join('')}</td></tr>`).join('')}</tbody></table></div><p class="note">Экспедиторов с доступом: ${drivers()} из ${org?.seats??'—'} по тарифу.</p>`;
window.reysSubHTML=()=>role!=='admin'?'':subHTML()+superHTML();
document.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;
 if(b.dataset.prole){const[id,r]=b.dataset.prole.split('|');const{error}=await sb.from('profiles').update({role:r}).eq('id',id);if(error)note(/Лимит/.test(error.message)?error.message:'Не удалось изменить доступ');loadProfiles()}
 if(b.dataset.act==='signout'){await sb.auth.signOut();location.reload()}
 const a=b.dataset.sub;
 if(a==='open'){document.querySelector('[data-otab="settings"]')?.click();setTimeout(()=>$('subSec')?.scrollIntoView({behavior:'smooth',block:'start'}),250)}
 if(a==='copy'){try{await navigator.clipboard.writeText(joinLink());note('Ссылка скопирована — отправьте её экспедитору')}catch{note(joinLink())}}
 if(a==='saveorg'){const{error}=await sb.from('orgs').update({name:$('orgName').value.trim()||org.name,phone:$('orgPhone').value.trim()}).eq('id',org.id);note(error?'Не удалось сохранить':'Сохранено');loadOrg();loadOrgs()}
 if(a==='saveplat'){const{error}=await sb.from('platform').update({price:+$('plPrice').value||0,wa:$('plWa').value.trim(),trial_days:+$('plTrial').value||0,pay_text:$('plText').value.trim(),updated_at:new Date().toISOString()}).eq('id',1);note(error?'Не удалось сохранить':'Сохранено');loadOrg()}
 if(b.dataset.saas){const[id,k,v]=b.dataset.saas.split('|'),o=orgs.find(x=>x.id===id);if(!o)return;const n=+v;
  const args={o:id,add_days:0,new_plan:null,new_seats:null,new_blocked:null,new_note:null};
  if(k==='seats')args.new_seats=Math.max(0,o.seats+n);else if(k==='block')args.new_blocked=!!n;else{args.add_days=n;if(o.plan!=='own')args.new_plan=k}
  const{error}=await sb.rpc('saas_set',args);note(error?'Не удалось: '+error.message:k==='seats'?'Места: '+args.new_seats:k==='block'?(n?'Заблокировано':'Разблокировано'):'Продлено');loadOrgs();if(id===org?.id)loadOrg()}});
window.reysSignOut=true;
/* ---- экран входа и регистрации ---- */
const Q=new URLSearchParams(location.search);
const box=document.createElement('div');box.id='auth';
box.innerHTML=`<style>#auth{position:fixed;inset:0;z-index:50;background:var(--bg,#fff);display:flex;align-items:center;justify-content:center;padding:24px;overflow:auto}#auth .in{width:min(400px,100%);display:grid;gap:12px;margin:auto}#auth img{width:84px;height:84px;border-radius:20px}#auth h1{margin:6px 0 0}#auth input{width:100%}#auth [hidden]{display:none!important}#auth .sw{background:none;border:0;color:var(--blue,#1f4bff);font-weight:600;min-height:40px}#auth .seg{display:grid;grid-template-columns:repeat(3,1fr)}#auth .seg button{padding:8px 6px}</style>
<div class="in"><img src="icon-180.png" alt=""><h1>Рейс<i style="font-style:normal;color:var(--blue,#1f4bff)">.</i></h1><div id="aMsg" class="m" style="font-size:15px">Войдите, чтобы начать работу.</div>
<div class="seg" id="aSeg" role="tablist"><button type="button" data-am="in" class="on">Вход</button><button type="button" data-am="new">Новая компания</button><button type="button" data-am="join">Я экспедитор</button></div>
<form id="aForm" style="display:grid;gap:10px"><input id="aCo" placeholder="Название компании" autocomplete="organization" hidden><input id="aPhone" type="tel" placeholder="Телефон (WhatsApp)" autocomplete="tel" hidden><input id="aCode" placeholder="Код компании (спросите в офисе)" autocapitalize="characters" autocomplete="off" hidden><input id="aEmail" type="email" autocomplete="username" placeholder="Почта" required><input id="aPass" type="password" autocomplete="current-password" placeholder="Пароль (не короче 6 знаков)" minlength="6" required><button class="btn w" id="aBtn">Войти</button></form>
<div id="aHint" class="m" style="font-size:13px"></div>
<div id="aWait" hidden style="display:grid;gap:8px"><button class="btn w" id="aRe">Проверить ещё раз</button><button class="btn alt w" id="aOut">Выйти</button></div></div>`;
document.body.appendChild(box);
let am='in';const msg=t=>{$('aMsg').textContent=t};
const HINT={in:'',new:'14 дней бесплатно, без карты. Вы станете офисом своей компании и пригласите экспедиторов.',join:'После регистрации офис вашей компании даст вам доступ.'};
function setMode(m){am=m;document.querySelectorAll('#aSeg button').forEach(b=>b.classList.toggle('on',b.dataset.am===m));
 $('aCo').hidden=$('aPhone').hidden=m!=='new';$('aCo').required=m==='new';$('aCode').hidden=m!=='join';$('aCode').required=m==='join';
 $('aPass').autocomplete=m==='in'?'current-password':'new-password';$('aBtn').textContent=m==='in'?'Войти':m==='new'?'Создать компанию':'Зарегистрироваться';$('aHint').textContent=HINT[m];
 msg(m==='in'?'Войдите, чтобы начать работу.':m==='new'?'Регистрация компании':'Регистрация экспедитора')}
$('aSeg').onclick=e=>{const b=e.target.closest('button');if(b)setMode(b.dataset.am)};
if(Q.get('code')){setMode('join');$('aCode').value=Q.get('code').toUpperCase()}else if(Q.has('new'))setMode('new');
$('aOut').onclick=async()=>{await sb.auth.signOut();location.reload()};
$('aRe').onclick=()=>enter();
$('aForm').onsubmit=async e=>{e.preventDefault();const email=$('aEmail').value.trim(),password=$('aPass').value,su=am!=='in';$('aBtn').disabled=true;msg(su?'Регистрирую…':'Вхожу…');
 const data=am==='new'?{company:$('aCo').value.trim(),phone:$('aPhone').value.trim()}:am==='join'?{code:$('aCode').value.trim().toUpperCase()}:{};
 const r=su?await sb.auth.signUp({email,password,options:{data,emailRedirectTo:location.origin+location.pathname}}):await sb.auth.signInWithPassword({email,password});$('aBtn').disabled=false;
 if(r.error){const m=r.error.message||'';msg(/invalid login/i.test(m)?'Неверная почта или пароль':/registered/i.test(m)?'Эта почта уже зарегистрирована — войдите':/database error|код компании/i.test(m)?(am==='join'?'Код компании не найден. Проверьте его у офиса.':'Не удалось создать компанию, попробуйте ещё раз'):/rate limit/i.test(m)?'Слишком много попыток, подождите немного':/confirm/i.test(m)?'Подтвердите почту по ссылке из письма, затем войдите':'Ошибка: '+m);return}
 if(su&&!r.data.session){setMode('in');msg('Готово! Откройте письмо на '+email+', подтвердите почту и войдите.');return}
 enter()};
async function enter(){const{data:{session}}=await sb.auth.getSession();if(!session){return}
 me=session.user;const{data,error}=await sb.from('profiles').select('role,org,super').eq('id',me.id).maybeSingle();
 const wait=()=>{$('aForm').hidden=true;$('aSeg').hidden=true;$('aHint').textContent='';$('aWait').hidden=false};
 if(error){msg('Нет связи с базой. Проверьте интернет и нажмите «Проверить ещё раз».');wait();return}
 role=data?.role||'pending';isSuper=!!data?.super;org=data?.org?{id:data.org}:null;
 if(org){const{data:o}=await sb.from('orgs').select('*').eq('id',org.id).maybeSingle();if(o)org=o}
 if(role==='pending'||role==='off'){msg(role==='off'?'Доступ отключён. Обратитесь в офис.':`Вы зарегистрированы как ${me.email}${org?.name?' в компании «'+org.name+'»':''}. Офис должен разрешить вам доступ (Настройки → Доступ) — потом нажмите «Проверить ещё раз».`);wait();return}
 if(Q.has('code')||Q.has('new'))history.replaceState(null,'',location.pathname);
 box.remove();okReady();loadProfiles();loadOrg();loadOrgs();setInterval(()=>{bar()},36e5)}
enter();
})();
