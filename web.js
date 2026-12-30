/* 웹사이트용 연결 층: 로그인, 저장, 파일, AI. 업무 화면(v123) 코드는 그대로 두고 window.claude 자리만 채움 */
(() => {
const C = window.BAZ_CONFIG || {}; const URL0 = String(C.url || '').trim().replace(/\/+$/, ''); const KEY = String(C.key || '').trim();
const SK = 'bazwork.session'; const ROLE = { member: '프로', head: '총괄·Manager', dir: '부문장', ceo: '대표' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = x => JSON.parse(JSON.stringify(x));
const err = (code, msg) => Object.assign(new Error(msg || code), { code, webMsg: msg });
const MSG = {
  not_member: '사용 권한이 없는 계정이에요. 관리자에게 확인해 주세요.', not_admin: '관리자만 할 수 있어요.', not_found: '이미 지워졌거나 없는 항목이에요. 새로고침해 주세요.',
  too_large: '내용이 너무 길어서 저장하지 못했어요. 나눠서 적어 주세요.', bad_email: '이메일 주소를 확인해 주세요.', no_name: '이름을 적어 주세요.', already_member: '이미 가입한 이메일이에요.',
  person_taken: '그 사람은 이미 다른 계정과 연결됐거나 초대 중이에요.', no_dept: '부서와 직책을 골라 주세요.', role_taken: '그 부서 책임자(또는 대표)가 이미 있어요. "사람, 부서 설정"에서 먼저 바꾸거나, 이미 적힌 사람에서 골라 주세요.',
  not_self: '내 권한은 내가 바꿀 수 없어요. 다른 관리자에게 부탁해 주세요.', not_empty: '이미 업무 자료나 다른 사용자가 있어서 넣지 않았어요. 자료 넣기는 맨 처음 한 번만 돼요.', no_me: '자료에서 나를 골라 주세요.',
  no_body: '어떤 문제인지 적어 주세요.', weak_password: '비밀번호는 8자 이상으로 만들어 주세요.', invite_required: '이 링크는 이미 썼거나 기간이 지났어요. 관리자에게 새 링크를 부탁해 주세요.' };
let session = null, me = null, rows = {}, last = 0, members = [], subs = {}, started = false, pollT = null, polling = null, ready, readyP = new Promise(r => { ready = r; });

/* ---------- 서버 부르기 ---------- */
const readSess = () => { try { return JSON.parse(localStorage.getItem(SK) || 'null'); } catch (e) { return null; } };
function saveSess(v){ session = v ? { access_token: v.access_token, refresh_token: v.refresh_token, exp: v.exp || Math.floor(Date.now() / 1000) + Number(v.expires_in || 3600) } : null;
  try { session ? localStorage.setItem(SK, JSON.stringify(session)) : localStorage.removeItem(SK); } catch (e) {} }
async function call(path, { body, raw, type, token, signal, method = 'POST', wait = 20000 } = {}){
  const ctl = new AbortController(); const stop = () => ctl.abort(); const t = setTimeout(stop, wait); if (signal) { if (signal.aborted) stop(); signal.addEventListener('abort', stop, { once: true }); }
  let r; try { r = await fetch(URL0 + path, { method, cache: 'no-store', signal: ctl.signal, headers: Object.assign({ apikey: KEY }, token ? { Authorization: 'Bearer ' + token } : {}, raw || body !== undefined ? { 'Content-Type': type || 'application/json' } : {}), body: raw || (body === undefined ? undefined : JSON.stringify(body)) });
    const tx = await r.text(); let j = null; try { j = tx ? JSON.parse(tx) : null; } catch (e) {}
    if (r.ok) return j;
    const m = (j && (j.message || j.msg || j.error_description || j.error)) || ''; const c = (j && (MSG[m] ? m : j.error_code || j.code)) || m;
    throw Object.assign(err(String(c || r.status), MSG[m]), { status: r.status, raw: m });
  } catch (e) { if (e.status) throw e; if (signal && signal.aborted) throw err('cancelled'); throw err('offline', '서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요.'); }
  finally { clearTimeout(t); if (signal) signal.removeEventListener('abort', stop); } }
let refreshing = null;
const locked = f => navigator.locks ? navigator.locks.request('bazwork.refresh', f) : f();
function refresh(old){ if (!refreshing) refreshing = locked(async () => {
    const s = readSess(); if (!s) { lock(''); throw err('signed_out'); } if (s.access_token !== old) { session = s; return; }
    try { saveSess(await call('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: s.refresh_token } })); }
    catch (e) { if (e.status && e.status < 500 && e.status !== 429) lock('로그인 기간이 끝났어요. 다시 로그인해 주세요.'); throw e; }
  }).finally(() => { refreshing = null; }); return refreshing; }
async function authed(path, o = {}, again){ if (!session) throw err('signed_out', '로그인해 주세요.');
  if (session.exp < Date.now() / 1000 + 60) await refresh(session.access_token);
  const tk = session.access_token;
  try { return await call(path, Object.assign({}, o, { token: tk })); }
  catch (e) { if (e.status === 401 && !again && e.code !== 'not_member') { await refresh(tk); return authed(path, o, true); } if (e.code === 'not_member') lock(MSG.not_member); throw e; } }
const rpc = (fn, body, o) => authed('/rest/v1/rpc/' + fn, Object.assign({ body: body || {} }, o));

/* ---------- 자료: 전부 받아 두고 바뀐 것만 다시 받음 ---------- */
const snap = c => { const docs = Object.entries(rows[c] || {}).filter(([, x]) => !x.x).map(([id, x]) => ({ id, exists: true, data: () => clone(x.d), metadata: {} })); return { docs, size: docs.length, empty: !docs.length, docChanges: () => [] }; };
const tell = cs => cs.forEach(c => (subs[c] || []).forEach(fn => { try { fn(snap(c)); } catch (e) { console.error(e); } }));
function take(list){ const ch = new Set(); list.forEach(x => { const c = rows[x.c] = rows[x.c] || {}; if (c[x.i] && c[x.i].r >= x.r) return; c[x.i] = { r: x.r, x: x.x, d: x.d }; ch.add(x.c); }); return ch; }
function pull(){ if (!polling) polling = (async () => { const ch = new Set(); let more = true;
    while (more) { const r = await rpc('doc_changes', { p_since: last }); take(r.rows).forEach(c => ch.add(c)); last = r.last; more = r.more; if (JSON.stringify(r.members) !== JSON.stringify(members)) { members = r.members; ch.add('people'); } }
    return ch; })().finally(() => { polling = null; }); return polling; }
const later = () => { clearTimeout(pollT); if (session) pollT = setTimeout(tick, document.hidden ? 60000 : 4000); };
async function tick(){ try { const ch = await pull(); net(true); if (started) tell(ch); } catch (e) { if (e.code === 'offline' || e.status >= 500) net(false); } later(); }
document.addEventListener('visibilitychange', () => { if (!document.hidden && started && session) tick(); });
function net(ok){ let e = document.getElementById('wb-net'); if (ok) { if (e) e.remove(); return; } if (e) return; e = document.createElement('div'); e.id = 'wb-net'; e.setAttribute('role', 'status'); e.textContent = '서버와 연결이 끊겼어요. 다시 연결하는 중이에요. 지금 바꾼 것은 저장되지 않을 수 있어요.'; document.body.appendChild(e); }
async function write(fn, body){ const r = await rpc(fn, body); tell(take([r])); }
const db = { doc: p => { const [c, id] = p.split('/'); return { set: d => write('doc_put', { p_col: c, p_id: id, p_data: d }), update: d => write('doc_patch', { p_col: c, p_id: id, p_data: d }), delete: () => write('doc_remove', { p_col: c, p_id: id }) }; },
  collection: c => ({ onSnapshot: fn => { (subs[c] = subs[c] || []).push(fn); setTimeout(() => fn(snap(c)), 0); return () => { subs[c] = subs[c].filter(x => x !== fn); }; } }) };
const user = { id: async () => me.id, isOwner: async () => !!me.admin, profiles: async () => Object.fromEntries(members.map(m => [m.id, m])) };

/* ---------- 파일 ---------- */
const EXT = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'text/plain': 'txt', 'text/csv': 'csv', 'text/markdown': 'md', 'application/json': 'json',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx', 'application/vnd.ms-excel': 'xls', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx', 'application/vnd.ms-powerpoint': 'ppt', 'application/x-hwp': 'hwp', 'application/x-hwpx': 'hwpx', 'application/zip': 'zip' };
const SAVE = /\.(xlsx?|docx?|pptx?|hwpx?|zip)$/;
const assets = { upload: async (file, { type }) => { if (file.size > 20971520) throw err('too_large'); const id = `${crypto.randomUUID()}.${EXT[type] || 'bin'}`; await authed('/storage/v1/object/files/' + id, { raw: file.slice(0, file.size, type), type, wait: 300000 }); return { id }; } };
async function openFile(id, name){ const dl = SAVE.test(id); const w = dl ? null : window.open('', '_blank'); if (w) { w.opener = null; w.document.title = '파일 여는 중'; }
  try { const r = await authed('/storage/v1/object/sign/files/' + encodeURIComponent(id), { body: { expiresIn: 300 } }); const u = URL0 + '/storage/v1' + (r.signedURL || r.signedUrl) + (dl ? '&download=' + encodeURIComponent(name || id) : ''); if (dl) say('내려받는 중이에요. 다운로드 폴더에서 열어 주세요.'); if (w) w.location.replace(u); else location.assign(u); }
  catch (e) { if (w) w.close(); say(e.webMsg || '파일을 열지 못했어요. 지워졌을 수 있어요.'); } }
const onFile = ev => { const a = ev.target.closest && ev.target.closest('a[href^="/_blob/"]'); if (!a || (ev.type === 'auxclick' && ev.button !== 1)) return; ev.preventDefault(); ev.stopPropagation(); openFile(a.getAttribute('href').slice(7), a.dataset.fn); };
document.addEventListener('click', onFile, true); document.addEventListener('auxclick', onFile, true);

/* ---------- AI ---------- */
const AI = '/functions/v1/ask';
async function aiCall(input, o = {}){ const messages = typeof input === 'string' ? [{ role: 'user', content: input }] : input;
  let r; try { r = await authed(AI, { body: { messages }, signal: o.signal, wait: 145000 }); } catch (e) { throw e; }
  return String((r && r.text) || ''); }
const sample = async (i, o) => ({ text: await aiCall(i, o), truncated: false });
sample.json = async (i, o) => { const text = await aiCall(i, o); const a = text.indexOf('{'), b = text.lastIndexOf('}'); try { return JSON.parse(text.slice(a, b + 1)); } catch (e) { throw Object.assign(err('invalid_json'), { text }); } };
const aiReady = async () => { try { await authed(AI, { body: { ping: true }, wait: 8000 }); return sample; } catch (e) { return null; } };
window.claude = { use: async n => { await readyP; return n === 'sample' ? aiReady() : ({ db, user, assets })[n] || null; } };

/* ---------- 화면 ---------- */
const css = `#wb-gate{position:fixed;inset:0;z-index:9000;background:var(--bg);color:var(--ink);display:grid;place-items:center;overflow:auto;padding:24px}
#wb-gate[hidden]{display:none}.wb-card{width:min(400px,100%);background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:28px;display:flex;flex-direction:column;gap:14px}
.wb-card h1,.wb-dlg h2{margin:0;font-size:20px;font-weight:700}.wb-card p,.wb-dlg p{margin:0;color:var(--muted);line-height:1.6}.wb-card form,.wb-dlg form{display:flex;flex-direction:column;gap:12px}
.wb-f{display:flex;flex-direction:column;gap:5px;font-weight:500;font-size:13px}.wb-f input,.wb-f select{font:inherit;font-size:15px;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink);width:100%;box-sizing:border-box}
.wb-b{font:inherit;font-weight:700;padding:11px 16px;border-radius:8px;border:1px solid var(--accent);background:#1D4FBF;color:#fff;cursor:pointer}.wb-b.g{background:transparent;color:var(--ink);border-color:var(--line);font-weight:500}.wb-b.s{padding:6px 10px;font-size:13px}.wb-b:disabled{opacity:.55;cursor:default}
.wb-b:focus-visible,.wb-f input:focus-visible,.wb-f select:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.wb-m{min-height:1.4em;font-size:13px;color:var(--muted)}.wb-m.bad{color:var(--late-fg)}
#wb-me{font:inherit;font-size:13px;padding:5px 10px;border-radius:7px;border:1px solid var(--line);background:transparent;color:inherit;cursor:pointer;margin-left:0;white-space:nowrap}#wb-me{border-color:#5A5D64}#wb-theme{display:inline-flex;border:1px solid #5A5D64;border-radius:7px;overflow:hidden;flex:none}#wb-theme button{font:inherit;font-size:13px;padding:5px 10px;border:0;background:transparent;color:#C9CBCF;cursor:pointer}#wb-theme button[aria-pressed=true]{background:#fff;color:#252628;font-weight:700}:root[data-theme="light"] #wb-me,:root[data-theme="light"] #wb-theme{border-color:#C9CCD3}:root[data-theme="light"] #wb-theme button{color:var(--muted)}:root[data-theme="light"] #wb-theme button[aria-pressed=true]{background:#292B31;color:#fff}#wb-theme button:focus-visible{outline:2px solid #7EA2FF;outline-offset:-2px}@media (max-width:1099px){#wb-theme{margin-left:auto}}
.wb-dlg{border:1px solid var(--line);border-radius:14px;background:var(--surface);color:var(--ink);width:min(720px,calc(100vw - 32px));max-height:calc(100vh - 48px);padding:22px;box-sizing:border-box;overflow:auto}.wb-dlg::backdrop{background:rgba(0,0,0,.55)}
.wb-col{display:flex;flex-direction:column;gap:16px}.wb-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.wb-row.sp{justify-content:space-between}.wb-sec{border-top:1px solid var(--line2);padding-top:14px;display:flex;flex-direction:column;gap:10px}.wb-sec h3{margin:0;font-size:15px}
.wb-ck{display:flex;gap:8px;align-items:center;cursor:pointer}.wb-ck input{appearance:auto;width:18px;height:18px;min-height:0;min-width:0;padding:0;margin:0;flex:none}.wb-2{display:grid;grid-template-columns:1fr 1fr;gap:12px}.wb-li{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:8px 0;border-bottom:1px solid var(--line2)}.wb-li small{color:var(--muted);display:block}
.wb-link{display:flex;gap:8px;background:var(--accent-soft);padding:12px;border-radius:10px}.wb-link input{flex:1;min-width:0;font:inherit;font-size:13px;padding:8px;border:1px solid var(--line);border-radius:7px;background:var(--surface);color:var(--ink)}
.wb-f textarea{font:inherit;font-size:15px;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink);width:100%;box-sizing:border-box;min-height:110px;resize:vertical}.wb-f textarea:focus-visible,.wb-drop:focus-within{outline:2px solid var(--accent);outline-offset:2px}
#wb-bug{font:inherit;font-size:13px;padding:5px 10px;border-radius:7px;border:1px solid #5A5D64;background:transparent;color:inherit;cursor:pointer;white-space:nowrap}:root[data-theme="light"] #wb-bug{border-color:#C9CCD3}#wb-bug b,.wb-tab b{display:inline-block;min-width:18px;padding:0 5px;margin-left:6px;border-radius:9px;background:#C62828;color:#fff;font-size:12px;line-height:18px;text-align:center;box-sizing:border-box}
.wb-drop{display:flex;flex-direction:column;align-items:center;gap:4px;padding:16px;border:2px dashed var(--line);border-radius:10px;text-align:center;cursor:pointer;font-size:14px}.wb-drop.on{border-color:var(--accent);background:var(--accent-soft)}.wb-drop small{color:var(--muted);line-height:1.6}.wb-drop input{position:absolute;opacity:0;width:1px;height:1px;min-height:0;min-width:0}
.wb-ths{display:flex;flex-wrap:wrap;gap:10px}.wb-ths:empty{display:none}.wb-th{position:relative;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:var(--bg);width:150px}.wb-th img,.wb-th video{display:block;width:150px;height:96px;object-fit:cover;background:#000}.wb-th small{display:block;padding:4px 8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--muted)}.wb-th button{position:absolute;top:4px;right:4px;font:inherit;font-size:12px;padding:3px 8px;border:0;border-radius:6px;background:rgba(0,0,0,.75);color:#fff;cursor:pointer}
.wb-tabs{display:flex;gap:8px;flex-wrap:wrap}.wb-tab{font:inherit;padding:8px 14px;border:1px solid var(--line);border-radius:8px;background:transparent;color:var(--ink);cursor:pointer}.wb-tab[aria-pressed=true]{border-color:var(--accent);background:var(--accent-soft);font-weight:700}
.wb-bug{border:1px solid var(--line);border-left:5px solid var(--line);border-radius:10px;padding:14px;display:flex;flex-direction:column;gap:10px}.wb-bug[data-s=new]{border-left-color:#C62828}.wb-bug[data-s=doing]{border-left-color:#C77700}.wb-bug[data-s=done]{border-left-color:#2E7D32}.wb-bug .tx{margin:0;color:var(--ink);white-space:pre-wrap;overflow-wrap:anywhere}.wb-bug small{color:var(--muted)}.wb-bug .wb-th{width:210px;cursor:pointer}.wb-bug .wb-th img,.wb-bug .wb-th video{width:210px;height:134px;object-fit:contain}.wb-rp{padding:10px 12px;border-radius:8px;background:var(--accent-soft);white-space:pre-wrap;overflow-wrap:anywhere}.wb-bug .wb-f input{font-size:14px;padding:8px 10px}
#wb-net{position:fixed;left:0;right:0;bottom:0;z-index:8000;background:var(--late-bg);color:var(--late-fg);text-align:center;padding:9px;font-weight:500}`;
document.head.appendChild(Object.assign(document.createElement('style'), { textContent: css }));
const gate = document.createElement('div'); gate.id = 'wb-gate'; document.body.appendChild(gate);
const card = (t, p, h) => { gate.hidden = false; gate.innerHTML = `<main class="wb-card"><b>업무관리 시스템</b><h1>${esc(t)}</h1>${p ? `<p>${p}</p>` : ''}${h || ''}<div class="wb-m" role="status" aria-live="polite"></div></main>`; const i = gate.querySelector('input:not([readonly])'); if (i) i.focus(); };
const note = (m, bad, root = gate) => { const e = root.querySelector('.wb-m'); if (e) { e.textContent = m; e.classList.toggle('bad', !!bad); } };
function say(m){ const t = document.getElementById('toast'); if (!t) return; t.textContent = m; t.hidden = false; clearTimeout(say.t); say.t = setTimeout(() => { t.hidden = true; }, 4000); }
/* 버튼을 누르는 동안 두 번 눌리지 않게 */
const busy = async (form, f, root) => { const b = form.querySelector('[type=submit]') || form; b.disabled = true; note('잠시만요...', false, root); try { await f(); } catch (e) { console.error(e.code || e); note(e.webMsg || '하지 못했어요. 잠시 뒤 다시 해 주세요.', true, root); } finally { b.disabled = false; } };
const clearLocal = () => { try { Object.keys(localStorage).filter(k => k.startsWith('askLog:')).forEach(k => localStorage.removeItem(k)); } catch (e) {} };
function lock(msg){ saveSess(null); clearTimeout(pollT); clearLocal(); if (started) { try { sessionStorage.setItem('bazwork.msg', msg || ''); } catch (e) {} location.reload(); return; } login(msg); }
/* 아이디·비밀번호 저장: 이메일만 이 브라우저에 적어 두고, 비밀번호는 사이트가 갖지 않고 브라우저의 비밀번호 저장에 맡김 */
const EK = 'bazwork.email', NK = 'bazwork.nosave';
const lsGet = k => { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } };
const lsSet = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} };
const keepOn = () => lsGet(NK) !== '1';
function keepPw(email, pw){ if (!keepOn()) return; lsSet(EK, email); try { if (window.PasswordCredential) navigator.credentials.store(new PasswordCredential({ id: email, password: pw, name: email })).catch(() => {}); } catch (e) {} }
function login(msg){ card('로그인', '', `<form><label class="wb-f">회사 이메일<input type="email" name="email" autocomplete="username" required></label><label class="wb-f">비밀번호<input type="password" name="pw" autocomplete="current-password" required></label><label class="wb-ck"><input type="checkbox" name="keep"> 아이디·비밀번호 저장</label><p class="wb-kp" style="font-size:13px"></p><button class="wb-b" type="submit">로그인</button></form><p style="font-size:13px">처음이거나 비밀번호를 잊었으면 관리자에게 링크를 부탁해 주세요.</p>`); if (msg) note(msg, true);
  const f = gate.querySelector('form'), kp = f.querySelector('.wb-kp'); f.keep.checked = keepOn(); const tip = () => { kp.textContent = f.keep.checked ? '로그인한 뒤 브라우저가 "저장할까요?" 하고 물으면 [저장]을 누르세요. 다음부터 자동으로 채워져요.' : '여럿이 쓰는 컴퓨터라면 이대로 두세요. 브라우저가 물어도 저장하지 마세요.'; }; tip();
  f.keep.onchange = () => { lsSet(NK, f.keep.checked ? '' : '1'); if (!f.keep.checked) lsSet(EK, ''); tip(); };
  if (keepOn() && lsGet(EK)) { f.email.value = lsGet(EK); f.pw.focus(); }
  f.onsubmit = ev => { ev.preventDefault(); busy(f, async () => { const em = f.email.value.trim().toLowerCase(), pw = f.pw.value; try { saveSess(await call('/auth/v1/token?grant_type=password', { body: { email: em, password: pw } })); keepPw(em, pw); } catch (e) { if (e.code === 'email_not_confirmed') { mailWait(em, true); return; } if (e.status === 400) throw err('bad_login', '이메일이나 비밀번호가 맞지 않아요.'); if (e.status === 429) throw err('slow', '여러 번 틀려서 잠시 막혔어요. 몇 분 뒤 다시 해 주세요.'); throw e; } await enter(); }); }; }
/* 가입 확인 메일 */
const MAIL = { over_email_send_rate_limit: '메일을 방금 보냈거나 너무 많이 보냈어요. 1분쯤 뒤, 안 되면 1시간 뒤 다시 해 주세요.', email_address_not_authorized: '서버의 메일 설정이 아직이라 확인 메일을 보내지 못했어요. 관리자에게 알려 주세요.' };
const back = () => '?redirect_to=' + encodeURIComponent(location.origin + location.pathname);
function mailWait(email, again){ card('메일을 확인해 주세요', `<b style="color:var(--ink)">${esc(email)}</b> 주소로 확인 메일을 ${again ? '보냈었어요' : '보냈어요'}. 메일 속 링크를 누르면 가입이 끝나요. 안 보이면 스팸함도 봐 주세요.`, `<div class="wb-row"><button class="wb-b" type="button" data-m="in">확인했어요, 로그인하기</button><button class="wb-b g" type="button" data-m="re">메일 다시 보내기</button></div>`);
  gate.querySelector('[data-m="in"]').onclick = () => login(); const b = gate.querySelector('[data-m="re"]'); b.onclick = () => busy(b, async () => { try { await call('/auth/v1/resend' + back(), { body: { type: 'signup', email } }); } catch (e) { throw MAIL[e.code] ? err(e.code, MAIL[e.code]) : e; } note('다시 보냈어요. 메일함을 확인해 주세요.'); }); }
async function invite(code){ card('초대 확인 중', '잠시만 기다려 주세요.'); let i = null; try { i = await call('/rest/v1/rpc/invite_check', { body: { p_code: code } }); } catch (e) { card('초대를 확인하지 못했어요', esc(e.webMsg || '잠시 뒤 링크를 다시 열어 주세요.')); return; }
  if (!i) { history.replaceState(null, '', location.pathname + location.search); if (session) { try { await enter(); say(MSG.invite_required); return; } catch (e) {} } login(MSG.invite_required); return; }
  saveSess(null); clearLocal(); const re = i.kind === 'reset'; card(re ? '새 비밀번호 만들기' : `${i.name}님, 반가워요`, re ? '새 비밀번호를 정해 주세요. 다른 컴퓨터에서는 다시 로그인해야 해요.' : '비밀번호만 정하면 바로 쓸 수 있어요.', `<form><label class="wb-f">회사 이메일<input type="email" name="email" value="${esc(i.email)}" autocomplete="username" readonly></label><label class="wb-f">비밀번호 (8자 이상)<input type="password" name="pw" minlength="8" maxlength="64" autocomplete="new-password" required></label><label class="wb-f">한 번 더<input type="password" name="pw2" minlength="8" maxlength="64" autocomplete="new-password" required></label><button class="wb-b" type="submit">${re ? '바꾸고 들어가기' : '시작하기'}</button></form>`);
  const f = gate.querySelector('form'); f.onsubmit = ev => { ev.preventDefault(); if (f.pw.value !== f.pw2.value) return note('두 비밀번호가 달라요.', true); busy(f, async () => {
    if (re) { await call('/rest/v1/rpc/reset_password', { body: { p_code: code, p_password: f.pw.value } }); try { saveSess(await call('/auth/v1/token?grant_type=password', { body: { email: i.email, password: f.pw.value } })); keepPw(i.email, f.pw.value); } catch (e) { if (e.code !== 'email_not_confirmed') throw e; history.replaceState(null, '', location.pathname + location.search); mailWait(i.email, true); return; } }
    else { let r; try { r = await call('/auth/v1/signup' + back(), { body: { email: i.email, password: f.pw.value, data: { invite: code } } }); } catch (e) { if (e.code === 'user_already_exists') throw err('dup', '이미 가입한 이메일이에요. 로그인해 주세요.'); if (MAIL[e.code]) throw err(e.code, MAIL[e.code]); if (e.code === 'weak_password') throw err('weak', '너무 쉬운 비밀번호예요. 더 길게 만들어 주세요.'); if (e.status >= 500) throw err('no', '가입하지 못했어요. 링크가 이미 쓰였거나 기간이 지났을 수 있어요. 관리자에게 새 링크를 부탁해 주세요.'); throw e; }
      if (!r || !r.access_token) { history.replaceState(null, '', location.pathname + location.search); mailWait(i.email); return; } saveSess(r); keepPw(i.email, f.pw.value); }
    history.replaceState(null, '', location.pathname + location.search); await enter(); }); }; }
async function enter(){ me = await rpc('whoami'); await pull(); started = true; gate.hidden = true; gate.innerHTML = ''; meBtn(); ready(); later(); }
function meBtn(){ const w = document.getElementById('ptwho'); if (!w || document.getElementById('wb-me')) return; const b = document.createElement('button'); b.type = 'button'; b.id = 'wb-me'; b.dataset.web = 'me'; b.textContent = me.admin ? '내 계정 · 사람 초대' : '내 계정'; w.after(themeBtn(), b); bugBtn(); }
/* 화면 색: 처음에는 밝게, 고른 것은 이 브라우저에 기억 */
const TK = 'bazwork.theme';
const setTheme = t => { document.documentElement.dataset.theme = t; document.querySelectorAll('#wb-theme button').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.t === t))); };
function themeBtn(){ const d = document.createElement('div'); d.id = 'wb-theme'; d.setAttribute('role', 'group'); d.setAttribute('aria-label', '화면 색'); const cur = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  d.innerHTML = [['light', '밝게'], ['dark', '어둡게']].map(([k, l]) => `<button type="button" data-t="${k}" aria-pressed="${k === cur}" title="화면을 ${l}">${l}</button>`).join('');
  d.onclick = ev => { const x = ev.target.closest('button'); if (!x) return; setTheme(x.dataset.t); try { localStorage.setItem(TK, x.dataset.t); } catch (e) {} }; return d; }
window.addEventListener('storage', ev => { if (ev.key === TK) setTheme(ev.newValue === 'dark' ? 'dark' : 'light'); });

/* ---------- 내 계정 창 ---------- */
let dlg = null;
function openDlg(html){ if (dlg) dlg.remove(); const d = dlg = document.createElement('dialog'); dlg.className = 'wb-dlg'; dlg.innerHTML = `<div class="wb-col">${html}<div class="wb-m" role="status" aria-live="polite"></div></div>`; document.body.appendChild(dlg); d.addEventListener('close', () => { d.remove(); if (dlg === d) dlg = null; }); dlg.showModal(); return dlg; }
const people = () => Object.entries(rows.people || {}).filter(([, x]) => !x.x).map(([id, x]) => Object.assign({ id }, x.d));
const plab = p => `${p.name || (members.find(m => m.id === p.uid) || {}).name || '이름 없음'} (${[p.role === 'ceo' ? '' : p.dept, p.team, p.title || ROLE[p.role]].filter(Boolean).join(' ')})`;
/* 초대 화면: 조직도의 사람과 실제 직책을 부서별로 보여 줌 */
const ptitle = p => { const t = p.title || (p.role === 'member' ? '' : ROLE[p.role]); return [p.team, t || '프로'].filter(Boolean).join(' '); };
const pname = p => p.name || (members.find(m => m.id === p.uid) || {}).name || '이름 없음';
const real = () => people().filter(p => !p.ex).sort((a, b) => (a.ord ?? 9999) - (b.ord ?? 9999));
const inDept = (p, x) => p.dept === x || (p.also || []).includes(x);
function whoOpts(){ const g = new Map(); real().filter(p => !p.uid).forEach(p => { const k = p.dept || '부서 없음'; if (!g.has(k)) g.set(k, []); g.get(k).push(p); });
  return `<option value="">이름을 고르세요</option><option value="_new">+ 목록에 없는 새로운 사람</option>${[...g].map(([k, l]) => `<optgroup label="${esc(k)}">${l.map(p => `<option value="${esc(p.id)}">${esc(pname(p))} · ${esc(ptitle(p))}</option>`).join('')}</optgroup>`).join('')}`; }
function seatOpts(x){ const l = real().filter(p => inDept(p, x)), teams = [...new Set(l.map(p => p.team).filter(Boolean))], v = o => esc(JSON.stringify(o)), op = (o, t) => `<option value="${v(o)}">${esc(t)}</option>`;
  const nw = [op({ role: 'member' }, '프로'), ...teams.map(t => op({ role: 'member', team: t }, `${t} 프로`))];
  if (!l.some(p => p.role === 'dir' || p.role === 'ceo')) nw.push(op({ role: 'dir' }, '부문장 (공석)'));
  if (l.some(p => p.role === 'head' && p.team)) teams.filter(t => !l.some(p => p.role === 'head' && p.team === t)).forEach(t => nw.push(op({ role: 'head', team: t }, `${t} 총괄 (공석)`))); else if (!l.some(p => p.role === 'head')) nw.push(op({ role: 'head' }, '총괄·Manager (공석)'));
  if (!real().some(p => p.role === 'ceo')) nw.push(op({ role: 'ceo' }, '대표 (공석)'));
  const has = l.filter(p => p.role !== 'member' || p.title);
  return `<optgroup label="새로 넣을 수 있는 자리">${nw.join('')}</optgroup>${has.length ? `<optgroup label="이미 있는 직책 (고르면 그분을 초대)">${has.map(p => `<option value="${v({ id: p.id })}"${p.uid ? ' disabled' : ''}>${esc(ptitle(p))} (${esc(pname(p))}${p.uid ? ', 이미 가입' : ''})</option>`).join('')}</optgroup>` : ''}`; }
async function account(focus){ let adm = null; if (me.admin) { try { adm = await rpc('members_list'); } catch (e) { return say(e.webMsg || '열지 못했어요.'); } }
  const blank = !Object.entries(rows).some(([c, o]) => c !== 'people' && Object.values(o).some(x => !x.x)); const d = openDlg(`<div class="wb-row sp"><h2>내 계정</h2><button class="wb-b g s" data-w="x">닫기</button></div>
    <div class="wb-row sp"><span><b>${esc(me.name)}</b> <small style="color:var(--muted)">${esc(me.email)}${me.admin ? ' · 관리자' : ''}</small></span><span class="wb-row"><button class="wb-b g s" data-w="pw">비밀번호 바꾸기</button><button class="wb-b g s" data-w="out">로그아웃</button></span></div>
    ${adm ? `<section class="wb-sec"><h3>사람 초대</h3><p>링크를 만들어 본인에게 보내 주세요. 7일 안에 한 번만 쓸 수 있어요.</p><form id="wb-inv"><label class="wb-f">누구를 초대할까요?<select name="person" required>${whoOpts()}</select></label><p id="wb-sel" role="status" hidden></p>
      <div class="wb-col" id="wb-new" style="gap:12px" hidden><label class="wb-f">이름<input name="name" maxlength="40"></label><div class="wb-2"><label class="wb-f">부서<select name="dept">${(window.BAZ_DEPTS || []).map(x => `<option>${esc(x)}</option>`).join('')}</select></label><label class="wb-f">직책<select name="seat"></select></label></div></div>
      <label class="wb-f">회사 이메일<input type="email" name="email" required></label>
      <label class="wb-ck"><input type="checkbox" name="admin"><span>관리자 권한도 주기 (사람 초대, 부서 설정, 프로젝트 삭제)</span></label><button class="wb-b" type="submit" style="align-self:flex-start">초대 링크 만들기</button></form><div id="wb-out"></div></section>
    <section class="wb-sec"><h3>쓰는 사람 ${adm.members.length}명</h3><div>${adm.members.map(m => `<div class="wb-li"><span>${esc(m.name)}${m.admin ? ' · 관리자' : ''}${m.active ? '' : ' · <b>사용 중지</b>'}${m.active && m.mail === false ? ' · 메일 확인 전' : ''}<small>${esc(m.email)}</small></span>${m.id === me.id ? '<small>나</small>' : `<span class="wb-row">${m.active ? `<button class="wb-b g s" data-w="reset" data-id="${esc(m.id)}">비밀번호 새로 만들기</button><button class="wb-b g s" data-w="adm" data-v="${m.admin ? 0 : 1}" data-id="${esc(m.id)}">${m.admin ? '관리자 빼기' : '관리자로'}</button><button class="wb-b g s" data-w="off" data-id="${esc(m.id)}">사용 중지</button>` : `<button class="wb-b g s" data-w="on" data-id="${esc(m.id)}">다시 쓰게 하기</button>`}</span>`}</div>`).join('')}
      ${adm.invites.map(i => `<div class="wb-li"><span>${esc(i.name)} · ${i.kind === 'reset' ? '비밀번호 링크 보냄' : '아직 가입 전'}<small>${esc(i.email)} · ${esc(new Date(i.until).toLocaleDateString('ko-KR'))}까지</small></span><button class="wb-b g s" data-w="cancel" data-id="${esc(i.email)}">링크 취소</button></div>`).join('')}</div></section>
    <section class="wb-sec"><h3>자료</h3><p>가끔 백업 파일을 내려받아 두세요. 올린 파일(PDF 등)은 들어 있지 않아요.</p><div class="wb-row"><button class="wb-b g s" data-w="backup">백업 내려받기</button>${blank && adm.members.length === 1 ? '<label class="wb-b g s">처음 자료 넣기<input type="file" accept=".json" hidden id="wb-imp"></label>' : ''}</div></section>` : ''}`);
  const inv = d.querySelector('#wb-inv'); if (inv) { const el = inv.elements, nb = d.querySelector('#wb-new'), sel = d.querySelector('#wb-sel'); if (focus) el.person.focus();
    const seats = () => { el.seat.innerHTML = seatOpts(el.dept.value); };
    const pick = () => { const nw = el.person.value === '_new', p = real().find(x => x.id === el.person.value); nb.hidden = !nw; nb.style.display = nw ? '' : 'none'; el.name.required = nw; sel.hidden = !p; sel.textContent = p ? `들어올 자리: ${[p.role === 'ceo' ? '' : p.dept, ptitle(p)].filter(Boolean).join(' ')}` : ''; };
    el.person.onchange = pick; el.dept.onchange = seats; seats(); pick();
    el.seat.onchange = () => { const v = JSON.parse(el.seat.value); if (v.id) { el.person.value = v.id; pick(); seats(); el.email.focus(); } };
    inv.onsubmit = ev => { ev.preventDefault(); busy(inv, async () => { let id = el.person.value, made = null, nm; 
      if (id === '_new') { nm = el.name.value.trim(); if (!nm) throw err('x', '이름을 써 주세요.'); const same = real().find(p => !p.uid && p.name === nm); if (same && inv.dataset.same !== same.id + nm) { inv.dataset.same = same.id + nm; throw err('x', `${nm}님은 이미 목록에 있어요 (${same.dept} ${ptitle(same)}). 위에서 골라 주세요. 이름만 같은 다른 분이면 한 번 더 누르세요.`); }
        const v = JSON.parse(el.seat.value), ords = people().map(p => p.ord).filter(x => x != null); id = made = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
        await db.doc('people/' + id).set(Object.assign({ uid: null, name: nm, dept: el.dept.value, role: v.role, team: v.team || '', title: '' }, ords.length ? { ord: Math.max(...ords) + 1 } : {})); }
      else nm = pname(real().find(p => p.id === id) || {});
      let c; try { c = await rpc('invite_new', { p_email: el.email.value, p_name: nm, p_person: id, p_dept: '', p_role: '', p_admin: el.admin.checked }); } catch (e) { if (made) await db.doc('people/' + made).delete().catch(() => {}); throw e; }
      if (made) { el.person.innerHTML = whoOpts(); el.person.value = made; pick(); seats(); }
      showLink(d, c, `${nm}님 초대 링크`); note('', false, d); }, d); };
    const im = d.querySelector('#wb-imp'); if (im) im.onchange = ev => importFile(ev.target.files[0], d); }
  return d; }
function showLink(d, code, title){ const u = location.origin + location.pathname + '#invite=' + code; const o = d.querySelector('#wb-out'); o.innerHTML = `<div class="wb-col" style="gap:6px"><b>${esc(title)}</b><div class="wb-link"><input readonly value="${esc(u)}" aria-label="링크"><button class="wb-b s" type="button">복사</button></div><small style="color:var(--muted)">본인에게만 보내 주세요. 이 창을 닫으면 다시 볼 수 없지만 새로 만들 수 있어요.</small></div>`; o.scrollIntoView({ block: 'center' });
  const i = o.querySelector('input'); i.onclick = () => i.select(); o.querySelector('button').onclick = async e => { i.select(); try { await navigator.clipboard.writeText(u); } catch (x) { document.execCommand('copy'); } e.target.textContent = '복사했어요'; }; }
const sure = (b, t) => { if (b.dataset.ok) return true; b.dataset.ok = 1; const o = b.textContent; b.textContent = t; setTimeout(() => { delete b.dataset.ok; b.textContent = o; }, 4000); return false; };
function changePw(){ const d = openDlg(`<div class="wb-row sp"><h2>비밀번호 바꾸기</h2><button class="wb-b g s" data-w="x">닫기</button></div><form><label class="wb-f">지금 비밀번호<input type="password" name="old" autocomplete="current-password" required></label><label class="wb-f">새 비밀번호 (8자 이상)<input type="password" name="pw" minlength="8" maxlength="64" autocomplete="new-password" required></label><label class="wb-f">한 번 더<input type="password" name="pw2" minlength="8" maxlength="64" autocomplete="new-password" required></label><button class="wb-b" type="submit">바꾸기</button></form>`);
  const f = d.querySelector('form'); f.onsubmit = ev => { ev.preventDefault(); if (f.pw.value !== f.pw2.value) return note('두 비밀번호가 달라요.', true, d); busy(f, async () => {
    try { saveSess(await call('/auth/v1/token?grant_type=password', { body: { email: me.email, password: f.old.value } })); } catch (e) { throw e.status === 400 ? err('x', '지금 비밀번호가 맞지 않아요.') : e; }
    try { await authed('/auth/v1/user', { method: 'PUT', body: { password: f.pw.value } }); } catch (e) { throw e.code === 'same_password' ? err('x', '지금과 다른 비밀번호로 정해 주세요.') : e; }
    keepPw(me.email, f.pw.value); d.close(); say('비밀번호를 바꿨어요.'); }, d); }; }
function backup(){ const o = {}; Object.keys(rows).forEach(c => { o[c] = {}; Object.entries(rows[c]).forEach(([id, x]) => { if (!x.x) o[c][id] = x.d; }); }); const names = Object.fromEntries(members.map(m => [m.id, m.name])); Object.values(o.people || {}).forEach(p => { if (p.uid && !p.name) p.name = names[p.uid] || null; });
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(o)], { type: 'application/json' })); a.download = `업무관리_백업_${new Date().toLocaleDateString('sv')}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
async function importFile(file, d){ if (!file) return; let o; try { o = JSON.parse(await file.text()); o = o.collections || o; if (!o.people || !Object.keys(o.people).length) throw 0; } catch (e) { return note('자료 파일이 아니에요. 백업 파일(.json)을 골라 주세요.', true, d); }
  const ps = Object.entries(o.people); const n = Object.values(o).reduce((a, c) => a + Object.keys(c).length, 0); const mine = (ps.find(([, p]) => p.uid) || ps[0])[0];
  const q = openDlg(`<h2>처음 자료 넣기</h2><p>${n}건을 넣어요. 프로젝트 ${Object.keys(o.projects || {}).length}개, 일반 프로젝트 ${Object.keys(o.gens || {}).length}개, 사람 ${ps.length}명.</p><form><label class="wb-f">이 자료에서 나는 누구인가요?<select name="who">${ps.map(([id, p]) => `<option value="${esc(id)}" ${id === mine ? 'selected' : ''}>${esc(p.uid && !p.name ? `${me.name} (${p.dept} ${ROLE[p.role] || ''})` : plab(p))}</option>`).join('')}</select></label><div class="wb-row"><button class="wb-b" type="submit">넣기</button><button class="wb-b g" type="button" data-w="x">취소</button></div></form>`);
  const f = q.querySelector('form'); f.onsubmit = ev => { ev.preventDefault(); busy(f, async () => { const k = await rpc('import_docs', { p: o, p_me: f.who.value }, { wait: 120000 }); tell(await pull()); q.close(); say(`${k}건을 넣었어요.`); }, q); }; }
document.addEventListener('click', async ev => { const t = ev.target.closest && ev.target.closest('[data-web],[data-w]'); if (!t) return; ev.preventDefault();
  if (t.dataset.web) return account(t.dataset.web === 'invite'); const id = t.dataset.id, w = t.dataset.w;
  if (w === 'x') return dlg.close(); if (w === 'pw') return changePw(); if (w === 'backup') return backup();
  if (w === 'out') { try { await authed('/auth/v1/logout?scope=local', { body: {} }); } catch (e) {} return lock(''); }
  try { if (w === 'reset') { const c = await rpc('invite_reset', { p_uid: id }); showLink(dlg, c, '비밀번호 새로 만들기 링크 (하루 안에 한 번)'); return; }
    if (w === 'off' && !sure(t, '한 번 더 누르면 중지')) return; if (w === 'adm' && !sure(t, '한 번 더 누르세요')) return;
    if (w === 'cancel') await rpc('invite_cancel', { p_email: id }); else if (w === 'on') await rpc('member_set', { p_uid: id, p_active: true, p_admin: false }); else if (w === 'off') await rpc('member_set', { p_uid: id, p_active: false, p_admin: false }); else if (w === 'adm') await rpc('member_set', { p_uid: id, p_active: true, p_admin: t.dataset.v === '1' });
    account(); } catch (e) { note(e.webMsg || '하지 못했어요. 다시 해 주세요.', true, dlg || gate); } }, true);
window.addEventListener('storage', ev => { if (ev.key !== SK || !started) return; const s = readSess(); if (!s) location.reload(); else session = s; });

/* ---------- 버그 신고: 누구나 신고, 관리자는 모아서 봄. 서버에 보관함(4_버그신고.sql)이 없으면 단추가 안 나옴 ---------- */
const BST = { new: '새 신고', doing: '고치는 중', done: '고침' }, BEXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };
const BMAX = 52428800, BNUM = 5; let draft = { text: '', files: [] }, bugN = 0, sending = false;
const bugPaint = () => { const b = document.getElementById('wb-bug'); if (b) { b.innerHTML = '버그 신고' + (bugN ? `<b>${bugN}</b>` : ''); b.title = bugN ? `아직 안 본 새 신고 ${bugN}개` : '잘 안 되는 것을 알려 주세요'; } };
async function bugCount(){ bugN = Number(await rpc('bug_count')) || 0; bugPaint(); }
async function bugBtn(){ try { await bugCount(); } catch (e) { if (e.status !== 404) setTimeout(bugBtn, 30000); return; } const me0 = document.getElementById('wb-me'); if (!me0 || document.getElementById('wb-bug')) return;
  const b = document.createElement('button'); b.type = 'button'; b.id = 'wb-bug'; b.onclick = () => bugOpen(bugN ? 'list' : 'new'); me0.before(b); bugPaint(); if (me.admin) setInterval(() => { if (!document.hidden && session) bugCount().catch(() => {}); }, 60000); }
/* 지금 어느 화면을 보고 있었는지 (자동으로 같이 보냄) */
const bugWhere = () => { const on = [...document.querySelectorAll('.ptg[aria-pressed="true"]')].filter(x => x.id !== 'tg-ai' && !x.hidden).map(x => x.textContent.trim()); return on.join(', ') || '알 수 없음'; };
const browserName = () => { const u = navigator.userAgent, m = u.match(/(Edg|Whale|OPR|SamsungBrowser|Firefox|Chrome|Version)\/(\d+)/g) || []; const has = k => m.find(x => x.startsWith(k + '/')); const f = ['Edg', 'Whale', 'OPR', 'SamsungBrowser', 'Firefox', 'Chrome', 'Version'].map(has).find(Boolean) || ''; const [k, v] = f.split('/'); return `${{ Edg: '엣지', Whale: '웨일', OPR: '오페라', SamsungBrowser: '삼성 인터넷', Firefox: '파이어폭스', Chrome: '크롬', Version: '사파리' }[k] || '브라우저'} ${v || ''}`.trim(); };
function bugOpen(tab, msg){ const where = dlg && dlg.dataset.where || bugWhere(); const d = openDlg(`<div class="wb-row sp"><h2>버그 신고</h2><button class="wb-b g s" data-w="x">닫기</button></div>
    <div class="wb-tabs"><button type="button" class="wb-tab" data-b="new" aria-pressed="${tab === 'new'}">신고하기</button><button type="button" class="wb-tab" data-b="list" aria-pressed="${tab === 'list'}">${me.admin ? '들어온 신고 모아보기' + (bugN ? `<b>${bugN}</b>` : '') : '내가 한 신고'}</button></div><div class="wb-col" id="wb-bb"></div>`);
  d.dataset.where = where; d.setAttribute('aria-label', '버그 신고');
  d.addEventListener('mousedown', ev => { if (ev.target !== d || sending) return; const r = d.getBoundingClientRect(); if (ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom) d.close(); });
  d.addEventListener('cancel', ev => { if (sending) ev.preventDefault(); });
  d.querySelectorAll('[data-b]').forEach(b => { b.onclick = () => { if (!sending) bugOpen(b.dataset.b); }; });
  if (tab === 'new') bugForm(d, where); else bugList(d, msg); }
function bugForm(d, where){ const box = d.querySelector('#wb-bb');
  box.innerHTML = `<form><label class="wb-f">어떤 문제인가요?<textarea name="text" maxlength="5000" required placeholder="예: [업무 추가]를 눌렀는데 저장이 안 돼요."></textarea></label>
    <label class="wb-drop"><input type="file" accept="${Object.keys(BEXT).join(',')}" multiple><b>사진·동영상 넣기 (없어도 돼요)</b><small>눌러서 고르거나, 끌어다 놓거나, 화면을 캡처한 뒤 Ctrl+V를 누르세요.<br>캡처: 윈도우 키 + Shift + S. ${BNUM}개까지, 한 개에 50MB까지.</small></label><div class="wb-ths"></div>
    <p style="font-size:13px">이름, 보던 화면(${esc(where)}), 브라우저 종류(${esc(browserName())})도 같이 보내요. 신고 내용은 나와 관리자만 볼 수 있어요.</p><button class="wb-b" type="submit" style="align-self:flex-start">보내기</button></form>`;
  const f = box.querySelector('form'), ths = f.querySelector('.wb-ths'), drop = f.querySelector('.wb-drop'), inp = drop.querySelector('input'); f.elements.text.value = draft.text; f.elements.text.oninput = () => { draft.text = f.elements.text.value; };
  const show = () => { ths.innerHTML = draft.files.map((x, i) => `<div class="wb-th">${x.file.type.startsWith('video/') ? `<video src="${x.url}" muted preload="metadata"></video>` : `<img src="${x.url}" alt="">`}<small>${esc(x.file.name)}</small><button type="button" data-i="${i}" aria-label="${esc(x.file.name)} 빼기">빼기</button></div>`).join(''); };
  ths.onclick = ev => { const b = ev.target.closest('button'); if (!b || sending) return; URL.revokeObjectURL(draft.files.splice(Number(b.dataset.i), 1)[0].url); note('', false, d); show(); };
  const add = list => { if (sending) return; const bad = []; [...list].forEach(file => { if (!BEXT[file.type]) bad.push(`${file.name}: 사진(PNG, JPG, GIF, WEBP)이나 동영상(MP4, WEBM, MOV)만 돼요.`); else if (file.size > BMAX) bad.push(`${file.name}: 50MB보다 커요. 짧게 잘라서 넣어 주세요.`); else if (draft.files.length >= BNUM) bad.push(`${file.name}: ${BNUM}개까지만 넣을 수 있어요.`); else draft.files.push({ file, url: URL.createObjectURL(file) }); }); note(bad.join(' '), true, d); show(); };
  inp.onchange = () => { add(inp.files); inp.value = ''; };
  d.addEventListener('paste', ev => { const l = [...(ev.clipboardData ? ev.clipboardData.files : [])]; if (l.length && f.isConnected) { ev.preventDefault(); add(l); } });
  d.addEventListener('dragover', ev => { ev.preventDefault(); drop.classList.add('on'); }); d.addEventListener('dragleave', ev => { if (!d.contains(ev.relatedTarget)) drop.classList.remove('on'); });
  d.addEventListener('drop', ev => { ev.preventDefault(); drop.classList.remove('on'); if (f.isConnected && ev.dataTransfer) add(ev.dataTransfer.files); });
  f.onsubmit = ev => { ev.preventDefault(); if (sending) return; if (!f.elements.text.value.trim()) return note(MSG.no_body, true, d); const btn = f.querySelector('[type=submit]'), lockUi = v => { sending = v; btn.disabled = v; f.elements.text.readOnly = v; d.querySelectorAll('[data-w="x"]').forEach(x => { x.disabled = v; }); }; lockUi(true);
    (async () => { const up = []; for (const [i, x] of draft.files.entries()) { note(`사진·동영상 올리는 중 ${i + 1}/${draft.files.length}. 창을 닫지 마세요.`, false, d);
        if (!x.id) { const id = `${me.id}/${crypto.randomUUID()}.${BEXT[x.file.type]}`; try { await authed('/storage/v1/object/bugs/' + id, { raw: x.file, type: x.file.type, wait: 900000 }); } catch (e) { throw e.webMsg ? e : err('x', `${x.file.name}을(를) 올리지 못했어요. 다시 보내거나, 빼고 보내 주세요.`); } x.id = id; }
        up.push({ id: x.id, name: x.file.name.slice(0, 120), type: x.file.type }); }
      note('보내는 중...', false, d); await rpc('bug_add', { p_body: f.elements.text.value, p_info: { where, browser: browserName(), size: `${innerWidth}x${innerHeight}` }, p_files: up }); })()
    .then(() => { lockUi(false); draft.files.forEach(x => URL.revokeObjectURL(x.url)); draft = { text: '', files: [] }; bugCount().catch(() => {}); bugOpen('list', '신고를 보냈어요. 고맙습니다.'); })
    .catch(e => { console.error(e.code || e); lockUi(false); note(e.webMsg || '보내지 못했어요. 적은 내용은 그대로 있으니 다시 눌러 주세요.', true, d); }); };
  show(); f.elements.text.focus(); }
const bugTime = t => new Date(t).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
async function bugList(d, msg, keep){ const box = d.querySelector('#wb-bb'); if (!keep) box.innerHTML = '<p>불러오는 중...</p>'; let l; try { l = await rpc('bug_list'); } catch (e) { box.innerHTML = '<p>신고를 불러오지 못했어요.</p><button type="button" class="wb-b g s" style="align-self:flex-start">다시 불러오기</button>'; box.querySelector('button').onclick = () => bugList(d); return; } if (!box.isConnected) return;
  const n = s => l.filter(x => x.state === s).length; let cur = keep || (me.admin ? ['new', 'doing', 'done'].find(n) || 'new' : 'all'); if (msg) note(msg, false, d);
  if (me.admin) { bugN = n('new'); bugPaint(); const t = d.querySelector('[data-b="list"]'); t.innerHTML = '들어온 신고 모아보기' + (bugN ? `<b>${bugN}</b>` : ''); }
  const draw = () => { const v = l.filter(x => cur === 'all' || x.state === cur);
    box.innerHTML = `<div class="wb-tabs" role="group" aria-label="상태로 나눠 보기">${(me.admin ? ['new', 'doing', 'done'] : []).map(s => `<button type="button" class="wb-tab" data-s="${s}" aria-pressed="${s === cur}">${BST[s]} ${n(s)}</button>`).join('')}</div>${v.length ? v.map(x => `<article class="wb-bug" data-s="${esc(x.state)}" data-id="${esc(x.id)}"><div class="wb-row sp"><span><b>${me.admin ? esc(x.name || '이름 없음') : esc(x.state === 'new' ? '확인 전' : BST[x.state])}</b> <small>${esc(bugTime(x.at))}</small></span><small>${esc([x.info.where, x.info.browser].filter(Boolean).join(' · '))}</small></div><p class="tx">${esc(x.body)}</p><div class="wb-ths">${x.files.map((f, i) => `<div class="wb-th" data-f="${i}"><small>${esc(f.name)}</small></div>`).join('')}</div>
      ${me.admin ? `<label class="wb-f">신고한 사람에게 남길 말 (없어도 돼요)<input name="reply" maxlength="2000" value="${esc(x.reply)}"></label><div class="wb-row">${Object.keys(BST).filter(s => s !== x.state).map(s => `<button type="button" class="wb-b s${s === 'new' || (s === 'doing' && x.state === 'done') ? ' g' : ''}" data-to="${s}">${{ new: '새 신고로 되돌리기', doing: x.state === 'done' ? '다시 고치는 중으로' : '고치는 중으로', done: '고침으로' }[s]}</button>`).join('')}<button type="button" class="wb-b g s" data-to="${esc(x.state)}">남길 말만 저장</button></div>` : x.reply ? `<div class="wb-rp"><b>관리자:</b> ${esc(x.reply)}</div>` : ''}</article>`).join('') : `<p>${me.admin ? `'${BST[cur]}'에 있는 신고가 없어요.` : '아직 신고한 것이 없어요.'}</p>`}`;
    box.querySelectorAll('[data-s].wb-tab').forEach(b => { b.onclick = () => { cur = b.dataset.s; note('', false, d); draw(); }; });
    box.querySelectorAll('.wb-bug').forEach(a => { const x = l.find(y => y.id === a.dataset.id);
      a.querySelectorAll('[data-to]').forEach(b => { b.onclick = async () => { const to = b.dataset.to; b.disabled = true; try { await rpc('bug_set', { p_id: x.id, p_state: to, p_reply: a.querySelector('[name=reply]').value }); await bugList(d, to === x.state ? '남길 말을 저장했어요.' : `${x.name || ''}님 신고를 '${BST[to]}'(으)로 옮겼어요.`, cur); } catch (e) { b.disabled = false; note(e.webMsg || '저장하지 못했어요. 다시 해 주세요.', true, d); } }; });
      a.querySelectorAll('[data-f]').forEach(h => bugMedia(h, x.files[Number(h.dataset.f)])); }); };
  draw(); }
async function bugMedia(h, f){ let u; try { const r = await authed('/storage/v1/object/sign/bugs/' + f.id.split('/').map(encodeURIComponent).join('/'), { body: { expiresIn: 3600 } }); u = URL0 + '/storage/v1' + (r.signedURL || r.signedUrl); } catch (e) { h.querySelector('small').textContent = `${f.name} (열지 못했어요)`; return; }
  const vid = f.type.startsWith('video/'), m = document.createElement(vid ? 'video' : 'img'); if (vid) { m.controls = true; m.preload = 'metadata'; } else { m.alt = f.name; m.title = '눌러서 크게 보기'; m.onclick = () => window.open(u, '_blank', 'noopener'); } m.src = u; h.prepend(m); }

/* ---------- 시작 ---------- */
(async () => {
  if (!/^https?:\/\//.test(URL0) || !KEY) return card('아직 서버와 연결 전이에요', 'config.js 파일에 Supabase 주소와 공개 키를 넣으면 로그인 화면이 나와요.');
  if (/^sb_secret_/.test(KEY)) return card('키를 바꿔 주세요', 'config.js에 비밀 키가 들어 있어요. 바로 지우고 공개 키(sb_publishable_)를 넣어 주세요. 그 비밀 키는 Supabase에서 새로 바꿔야 안전해요.');
  /* 확인 메일 링크에서 돌아온 경우: 주소에 붙은 로그인 정보는 쓰지 않고 바로 지움 */
  const from = new URLSearchParams(location.hash.slice(1));
  if (from.has('access_token') || from.has('error_code')) { const bad = from.has('error_code'); history.replaceState(null, '', location.pathname + location.search); session = readSess(); if (!session) { login(bad ? '메일 링크가 이미 쓰였거나 기간이 지났어요. 로그인해 보고, 안 되면 메일을 다시 받아 주세요.' : ''); if (!bad) note('이메일 확인이 끝났어요. 정한 비밀번호로 로그인해 주세요.'); return; } }
  const code = (location.hash.match(/^#invite=([0-9a-f]{64})$/) || [])[1]; session = readSess();
  window.addEventListener('hashchange', () => { if (/^#invite=/.test(location.hash)) location.reload(); });
  if (code) return invite(code);
  let msg = ''; try { msg = sessionStorage.getItem('bazwork.msg') || ''; sessionStorage.removeItem('bazwork.msg'); } catch (e) {}
  if (!session) return login(msg);
  const go = async () => { card('불러오는 중', ''); try { await enter(); } catch (e) { if (!session) return; card('서버에 연결하지 못했어요', '인터넷 연결을 확인해 주세요.', '<button class="wb-b" type="button">다시 연결</button>'); gate.querySelector('button').onclick = go; } }; go();
})();
})();
