/* «Рейс» standalone: вход, база Supabase и замена claude.use(). */
(()=>{
const C=window.REYS_CFG||{};
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sb=window.supabase.createClient(C.url,C.key,{auth:{persistSession:true,autoRefreshToken:true}});
let me=null,role=null,okReady,ready=new Promise(r=>okReady=r),profiles=[];
const colOf=p=>p.split('/').slice(0,-1).join('/'),idOf=p=>p.split('/').pop();
const meta={fromCache:false,hasPendingWrites:false};
const snap=r=>({id:idOf(r.path),exists:true,data:()=>r.data,metadata:meta});
const none=p=>({id:idOf(p),exists:false,data:()=>undefined,metadata:meta});
const cache={},lis={},dl={};
/* копия данных на устройстве: маршрут открывается и без интернета */
const CK='reys.c.';
const store=col=>{try{let rows=Object.values(cache[col]||{});if(col==='runs'||col==='visits'){const lim=new Date(Date.now()-35*864e5).toISOString().slice(0,10);rows=rows.filter(r=>r.path.split('/')[1].slice(0,10)>=lim)}localStorage.setItem(CK+col,JSON.stringify(rows))}catch(e){}};
const restore=col=>{try{const rows=JSON.parse(localStorage.getItem(CK+col)||'null');if(!rows)return false;const m={};for(const r of rows)m[r.path]=r;cache[col]=m;return true}catch(e){return false}};
const wipeLocal=()=>{try{Object.keys(localStorage).filter(k=>k.startsWith(CK)||k==='reys.role').forEach(k=>localStorage.removeItem(k))}catch(e){}};
function emit(col){const m=cache[col]||{};const docs=Object.values(m).sort((a,b)=>a.path<b.path?-1:1).map(snap);
 (lis[col]||new Set).forEach(f=>{try{f({docs,size:docs.length,empty:!docs.length,metadata:meta,docChanges:()=>[]})}catch(e){console.error(e)}});
 for(const p in dl)if(colOf(p)===col){const r=m[p];dl[p].forEach(f=>{try{f(r?snap(r):none(p))}catch(e){console.error(e)}})}}
const err=e=>{const m=String(e?.message||e||'');const code=e?.code==='42501'||/row-level security|permission/i.test(m)?'invalid_argument':'unavailable';const x=new Error(m);x.code=code;return x};
async function load(col){let all=[],from=0;for(;;){const{data,error}=await sb.from('docs').select('path,col,data').eq('col',col).range(from,from+999);if(error)throw err(error);all=all.concat(data);if(data.length<1000)break;from+=1000}
 const m={};for(const r of all)m[r.path]=r;cache[col]=m;meta.fromCache=false;store(col);emit(col)}
let chan=null;
function realtime(){if(chan)return;chan=sb.channel('docs-all').on('postgres_changes',{event:'*',schema:'public',table:'docs'},pl=>{
  const r=pl.new&&pl.new.path?pl.new:null,o=pl.old||{};const col=(r&&r.col)||o.col||colOf(r?.path||o.path||'');if(!cache[col])return;
  if(pl.eventType==='DELETE')delete cache[col][o.path];else cache[col][r.path]={path:r.path,col:r.col,data:r.data};store(col);emit(col)})
 .subscribe(st=>{if(st==='SUBSCRIBED')reloadAll()})}
function reloadAll(){for(const c in cache)load(c).catch(()=>{})}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&me)reloadAll()});
window.addEventListener('online',()=>{if(me)reloadAll()});
const ensure=col=>{if(!cache[col]&&!ensure[col]){restore(col);ensure[col]=load(col).catch(()=>{}).finally(()=>delete ensure[col])}realtime()};
const local=(p,d)=>{const col=colOf(p);if(!cache[col])return;if(d===null)delete cache[col][p];else cache[col][p]={path:p,col,data:d};store(col);emit(col)};
const deep=(a,b)=>{if(a&&b&&typeof a==='object'&&typeof b==='object'&&!Array.isArray(a)&&!Array.isArray(b)){const o={...a};for(const k in b)o[k]=deep(a[k],b[k]);return o}return b};
const db={
 collection(c){return{onSnapshot(next,onErr){(lis[c]||=new Set).add(next);if(cache[c])setTimeout(()=>emit(c));else{if(restore(c))setTimeout(()=>{meta.fromCache=true;emit(c);meta.fromCache=false});load(c).catch(e=>onErr&&onErr(err(e)))}realtime();return()=>lis[c].delete(next)}}},
 doc(p){const col=colOf(p);return{id:idOf(p),path:p,
  async get(){const{data,error}=await sb.from('docs').select('path,col,data').eq('path',p).maybeSingle();if(error)throw err(error);return data?snap(data):none(p)},
  async set(d){const prev=cache[col]?.[p];local(p,d);const{error}=await sb.from('docs').upsert({path:p,col,data:d,updated_at:new Date().toISOString()});if(error){local(p,prev?prev.data:null);throw err(error)}},
  async update(d){const prev=cache[col]?.[p];if(prev)local(p,deep(prev.data,d));const{error}=await sb.rpc('merge_doc',{p,c:col,patch:d});if(error){if(prev)local(p,prev.data);throw err(error)}},
  async delete(){const prev=cache[col]?.[p];local(p,null);const{error}=await sb.from('docs').delete().eq('path',p);if(error){if(prev)local(p,prev.data);throw err(error)}},
  onSnapshot(next){(dl[p]||=new Set).add(next);ensure(col);if(cache[col])setTimeout(()=>{const r=cache[col][p];next(r?snap(r):none(p))});return()=>dl[p].delete(next)}}}};
const user={canEdit:async()=>role==='admin',isOwner:async()=>role==='admin',can:async()=>role==='admin'||role==='driver',id:async()=>me?.id||null,me:async()=>({id:me?.id,name:me?.email||''})};
const downloads={async save({filename,data}){const b=data instanceof Blob?data:new Blob([data]);const u=URL.createObjectURL(b);const a=document.createElement('a');a.href=u;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),4000);return{status:'saved'}}};
window.claude={use:async n=>{await ready;return n==='db'?db:n==='user'?user:n==='downloads'?downloads:null}};
/* ---- доступ (для офиса) ---- */
async function loadProfiles(){if(role!=='admin')return;const{data}=await sb.from('profiles').select('id,email,role,created_at').order('created_at');profiles=data||[];window.reysRerender&&window.reysRerender()}
const RL={pending:'ждёт разрешения',driver:'экспедитор',admin:'офис',off:'отключён'};
window.reysAccessHTML=()=>role!=='admin'?'':`<h3>Доступ к приложению</h3><div class="scroll"><table><thead><tr><th>Почта</th><th>Роль</th><th></th></tr></thead><tbody>${profiles.map(p=>`<tr><td>${esc(p.email)}</td><td>${p.role==='pending'?'<span class="tag">ждёт разрешения</span>':esc(RL[p.role]||p.role)}</td><td style="white-space:nowrap">${p.id===me.id?'это вы':['driver','admin','off'].filter(r=>r!==p.role).map(r=>`<button class="ib" data-prole="${esc(p.id)}|${r}">${r==='driver'?'Экспедитор':r==='admin'?'Офис':'Отключить'}</button>`).join('')}</td></tr>`).join('')}</tbody></table></div><p class="note">Экспедитор сам регистрируется в приложении по своей почте, а вы здесь даёте ему доступ.</p>`;
document.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;
 if(b.dataset.prole){const[id,r]=b.dataset.prole.split('|');await sb.from('profiles').update({role:r}).eq('id',id);loadProfiles()}
 if(b.dataset.act==='signout'){wipeLocal();await sb.auth.signOut();location.reload()}});
window.reysSignOut=true;
/* ---- экран входа ---- */
const box=document.createElement('div');box.id='auth';
box.innerHTML=`<style>#auth{position:fixed;inset:0;z-index:50;background:var(--bg,#fff);display:flex;align-items:center;justify-content:center;padding:24px}#auth .in{width:min(380px,100%);display:grid;gap:12px}#auth img{width:84px;height:84px;border-radius:20px}#auth h1{margin:6px 0 0}#auth input{width:100%}#auth [hidden]{display:none!important}#auth .sw{background:none;border:0;color:var(--blue,#1f4bff);font-weight:600;min-height:40px}</style>
<div class="in"><img src="icon-180.png" alt=""><h1>Рейс<i style="font-style:normal;color:var(--blue,#1f4bff)">.</i></h1><div id="aMsg" class="m" style="font-size:15px">Войдите, чтобы начать работу.</div>
<form id="aForm" style="display:grid;gap:10px"><input id="aEmail" type="email" autocomplete="username" placeholder="Почта" required><input id="aPass" type="password" autocomplete="current-password" placeholder="Пароль (не короче 6 знаков)" minlength="6" required><button class="btn w" id="aBtn">Войти</button></form>
<button class="sw" id="aSw">Нет аккаунта? Зарегистрироваться</button><div id="aWait" hidden style="display:grid;gap:8px"><button class="btn w" id="aRe">Проверить ещё раз</button><button class="btn alt w" id="aOut">Выйти</button></div></div>`;
document.body.appendChild(box);
let signup=false;const msg=t=>{$('aMsg').textContent=t};
$('aSw').onclick=()=>{signup=!signup;$('aBtn').textContent=signup?'Зарегистрироваться':'Войти';$('aSw').textContent=signup?'Уже есть аккаунт? Войти':'Нет аккаунта? Зарегистрироваться'};
$('aOut').onclick=async()=>{wipeLocal();await sb.auth.signOut();location.reload()};
$('aRe').onclick=()=>enter();
$('aForm').onsubmit=async e=>{e.preventDefault();const email=$('aEmail').value.trim(),password=$('aPass').value;$('aBtn').disabled=true;msg(signup?'Регистрирую…':'Вхожу…');
 const r=signup?await sb.auth.signUp({email,password}):await sb.auth.signInWithPassword({email,password});$('aBtn').disabled=false;
 if(r.error){msg(/invalid login/i.test(r.error.message)?'Неверная почта или пароль':/registered/i.test(r.error.message)?'Эта почта уже зарегистрирована, войдите':'Ошибка: '+r.error.message);return}
 if(signup&&!r.data.session){msg('Готово. Подтвердите почту по ссылке из письма, затем войдите.');signup=false;$('aSw').click();$('aSw').click();return}
 enter()};
async function enter(){const{data:{session}}=await sb.auth.getSession();if(!session){return}
 me=session.user;const{data,error}=await sb.from('profiles').select('role').eq('id',me.id).maybeSingle();
 if(error&&localStorage.getItem('reys.role')){role=localStorage.getItem('reys.role');box.remove();okReady();return}
 if(error){msg('Нет связи с базой. Проверьте интернет и нажмите «Проверить ещё раз».');$('aForm').hidden=true;$('aSw').hidden=true;$('aWait').hidden=false;return}
 role=data?.role||'pending';
 if(role==='pending'||role==='off')wipeLocal();else localStorage.setItem('reys.role',role);
 if(role==='pending'||role==='off'){msg(role==='off'?'Доступ отключён. Обратитесь в офис.':`Вы зарегистрированы как ${me.email}. Офис должен разрешить вам доступ — потом нажмите «Проверить ещё раз».`);$('aForm').hidden=true;$('aSw').hidden=true;$('aWait').hidden=false;return}
 box.remove();okReady();loadProfiles()}
enter();
})();
