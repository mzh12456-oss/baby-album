(() => {
'use strict';
const C = window.APP_CONFIG || {};
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const qs = o => new URLSearchParams(o).toString();
const low = s => String(s || '').trim().toLowerCase();

const SCOPE_DRIVE = 'https://www.googleapis.com/auth/drive';
const SCOPE_CAL = 'https://www.googleapis.com/auth/calendar';
const SCOPES = ['openid', 'email', 'profile', SCOPE_DRIVE, SCOPE_CAL].join(' ');
const DRIVE = 'https://www.googleapis.com/drive/v3';
const UP = 'https://www.googleapis.com/upload/drive/v3';
const CAL = 'https://www.googleapis.com/calendar/v3';
const FOLDER = 'application/vnd.google-apps.folder';
const CFG_NAME = 'baby-site-config.json';
const PH = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>');

const S = { token: null, exp: 0, email: '', cfg: null, recs: [], events: [], mine: [], mineErr: '', calErr: '', blobs: new Map(), peek: {} };
const ls = {
  get(k, d) { try { const v = localStorage.getItem('bb.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('bb.' + k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem('bb.' + k); } catch (e) {} }
};

/* ---------- 날짜 ---------- */
const pd = s => { const [y, m, d] = String(s || '').split('-').map(Number); return y && m && d ? new Date(y, m - 1, d) : null; };
const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const today = () => ymd(new Date());
const fmt = s => { const d = pd(s); return d ? `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}` : ''; };
const WK = '일월화수목금토';
const BIRTH = pd(C.BIRTHDAY) || new Date(2026, 5, 4);
const DOL = new Date(BIRTH.getFullYear() + 1, BIRTH.getMonth(), BIRTH.getDate());
const daysBetween = (a, b) => Math.round((b - a) / 864e5);
function ageAt(s) {
  const d = pd(s) || pd(today());
  let m = (d.getFullYear() - BIRTH.getFullYear()) * 12 + d.getMonth() - BIRTH.getMonth();
  let anchor = new Date(BIRTH.getFullYear(), BIRTH.getMonth() + m, BIRTH.getDate());
  if (anchor > d) { m--; anchor = new Date(BIRTH.getFullYear(), BIRTH.getMonth() + m, BIRTH.getDate()); }
  return { m: Math.max(0, m), d: Math.max(0, daysBetween(anchor, d)), days: daysBetween(BIRTH, d) + 1, before: d < BIRTH };
}
const ageLabel = s => { const a = ageAt(s); return a.before ? '태어나기 전' : `생후 ${a.m}개월 ${a.d}일`; };
const byDate = (a, b) => String(b.date || '').localeCompare(String(a.date || '')) || (b.updatedAt || 0) - (a.updatedAt || 0);
const josa = w => { const c = String(w).charCodeAt(String(w).length - 1) - 0xAC00; return c >= 0 && c < 11172 && c % 28 ? '이' : '가'; };
const who = () => S.role || '엄마';
async function sha(s) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(low(s))); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }

/* ---------- 화면 도우미 ---------- */
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3200); }
function setStatus(m) { $('#status').textContent = m || ''; }
function sheet(html) { $('#sheet').innerHTML = html; $('#sheetWrap').hidden = false; hydrate($('#sheet')); }
function closeSheet() { $('#sheetWrap').hidden = true; $('#sheet').innerHTML = ''; }
function showLogin(msg) {
  $('#app').hidden = true; $('#login').hidden = false;
  $('#loginTitle').textContent = (C.TITLE || C.BABY_NAME || '우리 아기') + ' 성장기록';
  $('#loginAge').textContent = ageLabel(today());
  if (msg) $('#loginMsg').textContent = msg;
}
function showApp() {
  $('#login').hidden = true; $('#app').hidden = false;
  $('#topName').textContent = C.TITLE || C.BABY_NAME || '우리 아기';
  $('#topAge').textContent = ageLabel(today());
}

/* ---------- 구글 로그인 ---------- */
class AuthErr extends Error { constructor() { super('auth'); } }
let tc = null;
function initGIS() {
  return new Promise((res, rej) => {
    const t0 = Date.now();
    const t = setInterval(() => {
      if (window.google && google.accounts && google.accounts.oauth2) {
        clearInterval(t);
        tc = google.accounts.oauth2.initTokenClient({ client_id: C.CLIENT_ID, scope: SCOPES, callback: () => {} });
        res();
      } else if (Date.now() - t0 > 15000) { clearInterval(t); rej(new Error('구글 로그인 모듈을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.')); }
    }, 100);
  });
}
function login(prompt) {
  return new Promise((res, rej) => {
    tc.callback = r => {
      if (r.error) { rej(new Error(r.error_description || r.error)); return; }
      if (!google.accounts.oauth2.hasGrantedAllScopes(r, SCOPE_DRIVE, SCOPE_CAL)) {
        rej(new Error('드라이브와 캘린더 권한을 모두 허용해야 쓸 수 있어요. 다시 로그인하면서 체크박스를 모두 선택해 주세요.')); return;
      }
      S.token = r.access_token; S.exp = Date.now() + (Number(r.expires_in || 3600) - 120) * 1000;
      ls.set('tok', { t: S.token, e: S.exp }); res();
    };
    tc.error_callback = e => rej(new Error(e && e.type === 'popup_closed' ? '로그인 창이 닫혔어요.' : '로그인 창을 열지 못했어요. 팝업 차단을 꺼주세요.'));
    const hint = ls.get('email', '');
    tc.requestAccessToken(hint ? { prompt: prompt || '', login_hint: hint } : { prompt: prompt || '' });
  });
}
// 토큰이 곧 끝나면 사용자의 탭(클릭) 안에서 조용히 새로 받아요.
function refreshIfNeeded() { if (tc && S.token && Date.now() > S.exp - 10 * 60e3) login('').catch(() => {}); }

async function api(url, opt = {}) {
  if (!S.token || Date.now() > S.exp) throw new AuthErr();
  const h = Object.assign({ Authorization: 'Bearer ' + S.token }, opt.headers || {});
  let body = opt.body;
  if (opt.json !== undefined) { h['Content-Type'] = 'application/json'; body = JSON.stringify(opt.json); }
  const r = await fetch(url, { method: opt.method || 'GET', headers: h, body });
  if (r.status === 401) { S.token = null; ls.del('tok'); throw new AuthErr(); }
  if (!r.ok) { let m = ''; try { m = (await r.json()).error.message; } catch (e) {} const er = new Error(m || ('HTTP ' + r.status)); er.status = r.status; throw er; }
  if (opt.raw) return r;
  if (r.status === 204) return null;
  const ct = r.headers.get('content-type') || '';
  return ct.includes('json') ? r.json() : r.text();
}

/* ---------- 드라이브 ---------- */
async function listFiles(q, fields) {
  let out = [], pt = '';
  do {
    const p = { q, fields: 'nextPageToken,' + fields, pageSize: 1000, spaces: 'drive' };
    if (pt) p.pageToken = pt;
    const r = await api(DRIVE + '/files?' + qs(p));
    out = out.concat(r.files || []); pt = r.nextPageToken || '';
  } while (pt);
  return out;
}
const mkFolder = (name, parent) => api(DRIVE + '/files?fields=id', { method: 'POST', json: Object.assign({ name, mimeType: FOLDER }, parent ? { parents: [parent] } : {}) });
function multipart(meta, blob) {
  const b = 'bb' + Math.random().toString(36).slice(2);
  const body = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${blob.type || 'application/octet-stream'}\r\n\r\n`, blob, `\r\n--${b}--`]);
  return { body, headers: { 'Content-Type': 'multipart/related; boundary=' + b } };
}
function putJson(meta, obj, id) {
  const m = multipart(meta, new Blob([JSON.stringify(obj)], { type: 'application/json' }));
  return api(UP + '/files' + (id ? '/' + id : '') + '?uploadType=multipart&fields=id,modifiedTime', { method: id ? 'PATCH' : 'POST', body: m.body, headers: m.headers });
}
async function uploadOriginal(file, parent, onp) {
  const type = file.type || 'application/octet-stream';
  const r = await api(UP + '/files?uploadType=resumable&fields=id', {
    method: 'POST', raw: true,
    json: { name: file.name || ('media-' + Date.now()), parents: [parent], mimeType: type },
    headers: { 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(file.size) }
  });
  const loc = r.headers.get('Location');
  if (!loc) throw new Error('업로드 주소를 받지 못했어요.');
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    x.open('PUT', loc);
    x.setRequestHeader('Content-Type', type);
    x.upload.onprogress = e => { if (e.lengthComputable && onp) onp(e.loaded / e.total); };
    x.onload = () => { if (x.status >= 200 && x.status < 300) { try { res(JSON.parse(x.responseText)); } catch (e) { rej(e); } } else rej(new Error('업로드 실패 (' + x.status + ')')); };
    x.onerror = () => rej(new Error('네트워크가 끊겼어요.'));
    x.send(file);
  });
}
async function makeThumb(file) {
  const W = 640;
  const draw = (src, w, h) => {
    const s = Math.min(1, W / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
  };
  try {
    if (/^image\//.test(file.type)) { const b = await createImageBitmap(file); return await draw(b, b.width, b.height); }
    if (/^video\//.test(file.type)) {
      const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto';
      const u = URL.createObjectURL(file); v.src = u;
      await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = rej; setTimeout(rej, 10000); });
      v.currentTime = Math.min(1, (v.duration || 2) / 2);
      await new Promise(res => { v.onseeked = res; setTimeout(res, 4000); });
      const t = await draw(v, v.videoWidth, v.videoHeight); URL.revokeObjectURL(u); return t;
    }
  } catch (e) {}
  return null;
}
function blobUrl(id) {
  if (S.blobs.has(id)) return S.blobs.get(id);
  const p = api(DRIVE + '/files/' + encodeURIComponent(id) + '?alt=media', { raw: true }).then(r => r.blob()).then(b => URL.createObjectURL(b));
  S.blobs.set(id, p); p.catch(() => S.blobs.delete(id));
  return p;
}
const io = new IntersectionObserver(es => es.forEach(e => {
  if (!e.isIntersecting) return;
  io.unobserve(e.target);
  blobUrl(e.target.dataset.thumb).then(u => { e.target.src = u; }).catch(() => {});
}), { rootMargin: '300px' });
function hydrate(root) { root.querySelectorAll('img[data-thumb]').forEach(i => io.observe(i)); }

/* ---------- 처음 설정 ---------- */
function askPartner() {
  return new Promise(res => {
    sheet(`<form id="pf" class="form"><h2>처음 설정</h2><p style="margin:0">아빠 구글 드라이브에 '${esc(C.FOLDER_NAME)}' 폴더와 '${esc(C.CALENDAR_NAME)}' 캘린더를 만들고 엄마 계정에 공유할게요.</p>
      <label>엄마 구글 이메일<input id="pEmail" type="email" required autocomplete="off" placeholder="example@gmail.com"></label>
      <p class="err" id="perr"></p><div class="btns"><button class="btn pri">공유하고 시작하기</button></div></form>`);
    $('#pf').addEventListener('submit', async ev => {
      ev.preventDefault();
      const v = low($('#pEmail').value);
      if (C.PARTNER_HASH && await sha(v) !== C.PARTNER_HASH) { $('#perr').textContent = '등록된 엄마 이메일과 달라요. 다시 확인해 주세요.'; return; }
      closeSheet(); res(v);
    });
  });
}
async function setup() {
  const isOwner = S.role === '아빠';
  const cached = ls.get('cfg', null);
  if (cached && cached.recId) { S.cfg = cached; return; }
  const found = await listFiles(`name='${CFG_NAME}' and trashed=false`, 'files(id,owners(emailAddress))');
  const f = found[0];
  if (f) {
    S.cfg = await api(DRIVE + '/files/' + f.id + '?alt=media');
    if (typeof S.cfg === 'string') S.cfg = JSON.parse(S.cfg);
  } else if (isOwner) {
    setStatus('처음 설정 중이에요…');
    const partner = await askPartner();
    const root = await mkFolder(C.FOLDER_NAME);
    const media = await mkFolder('사진·동영상 원본', root.id);
    const thumb = await mkFolder('미리보기 (자동)', root.id);
    const rec = await mkFolder('기록 (자동)', root.id);
    const cal = await api(CAL + '/calendars', { method: 'POST', json: { summary: C.CALENDAR_NAME, timeZone: 'Asia/Seoul' } });
    if (partner) {
      await api(DRIVE + '/files/' + root.id + '/permissions?' + qs({ sendNotificationEmail: 'true', emailMessage: (C.BABY_NAME || '우리 아기') + ' 성장기록 폴더를 공유했어요.' }),
        { method: 'POST', json: { role: 'writer', type: 'user', emailAddress: partner } });
      await api(CAL + '/calendars/' + encodeURIComponent(cal.id) + '/acl?sendNotifications=true',
        { method: 'POST', json: { role: 'writer', scope: { type: 'user', value: partner } } });
    }
    S.cfg = { v: 1, rootId: root.id, mediaId: media.id, thumbId: thumb.id, recId: rec.id, calendarId: cal.id, createdAt: today() };
    await putJson({ name: CFG_NAME, parents: [root.id], mimeType: 'application/json' }, S.cfg);
  } else {
    throw new Error('아빠 계정으로 먼저 한 번 로그인해서 처음 설정을 마쳐 주세요. 그다음부터 엄마 계정으로 들어올 수 있어요.');
  }
  if (!isOwner) { try { await api(CAL + '/users/me/calendarList', { method: 'POST', json: { id: S.cfg.calendarId } }); } catch (e) { if (e instanceof AuthErr) throw e; } }
  ls.set('cfg', S.cfg);
}

/* ---------- 기록 ---------- */
function recsFromCache() { return Object.entries(ls.get('recs', {})).map(([id, v]) => Object.assign({}, v.d, { id })); }
async function loadRecs() {
  const cache = ls.get('recs', {});
  const files = await listFiles(`'${S.cfg.recId}' in parents and trashed=false`, 'files(id,modifiedTime)');
  const next = {}, need = [];
  files.forEach(f => { const c = cache[f.id]; if (c && c.mt === f.modifiedTime) next[f.id] = c; else need.push(f); });
  for (let i = 0; i < need.length; i += 8) {
    await Promise.all(need.slice(i, i + 8).map(async f => {
      try { let d = await api(DRIVE + '/files/' + f.id + '?alt=media'); if (typeof d === 'string') d = JSON.parse(d); next[f.id] = { mt: f.modifiedTime, d }; }
      catch (e) { if (e instanceof AuthErr) throw e; }
    }));
  }
  ls.set('recs', next);
  S.recs = Object.entries(next).map(([id, v]) => Object.assign({}, v.d, { id }));
}
async function saveRec(rec) {
  const body = Object.assign({}, rec); const id = body.id; delete body.id;
  body.updatedAt = Date.now(); if (!body.by) body.by = who();
  const ap = { type: body.type, date: body.date || '' };
  const meta = id ? { appProperties: ap } : { name: `${body.type}-${body.date || today()}-${Date.now().toString(36)}.json`, parents: [S.cfg.recId], mimeType: 'application/json', appProperties: ap };
  const r = await putJson(meta, body, id);
  const cache = ls.get('recs', {}); cache[r.id] = { mt: r.modifiedTime, d: body }; ls.set('recs', cache);
  S.recs = S.recs.filter(x => x.id !== r.id).concat(Object.assign({}, body, { id: r.id }));
}
async function delRec(id) {
  await api(DRIVE + '/files/' + id, { method: 'PATCH', json: { trashed: true } });
  const cache = ls.get('recs', {}); delete cache[id]; ls.set('recs', cache);
  S.recs = S.recs.filter(x => x.id !== id);
}

/* ---------- 캘린더 ---------- */
async function loadEvents() {
  const min = pd(today()); const max = new Date(min); max.setDate(max.getDate() + 120);
  const r = await api(CAL + '/calendars/' + encodeURIComponent(S.cfg.calendarId) + '/events?' + qs({ timeMin: min.toISOString(), timeMax: max.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '100' }));
  S.events = r.items || []; S.calErr = '';
}
async function loadMine() {
  const min = pd(today()); const max = new Date(min); max.setDate(max.getDate() + 120);
  try {
    const r = await api(CAL + '/calendars/primary/events?' + qs({ timeMin: min.toISOString(), timeMax: max.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '150' }));
    S.mine = (r.items || []).filter(e => e.status !== 'cancelled'); S.mineErr = '';
  } catch (e) { if (e instanceof AuthErr) throw e; S.mineErr = e.message; }
}
const srcOf = e => (e.extendedProperties && e.extendedProperties.shared && e.extendedProperties.shared.srcId) || '';
async function shareEvent(src) {
  const body = { summary: src.summary || '(제목 없음)', description: (src.description ? src.description + '\n\n' : '') + '— ' + who() + ' 캘린더에서 공유', start: src.start, end: src.end, extendedProperties: { shared: { srcId: src.id, by: who() } } };
  if (src.location) body.location = src.location;
  await api(CAL + '/calendars/' + encodeURIComponent(S.cfg.calendarId) + '/events', { method: 'POST', json: body });
}
async function addEvent(v) {
  let start, end;
  if (v.time) { const s = new Date(v.date + 'T' + v.time + ':00'); const e = new Date(s.getTime() + 3600e3); start = { dateTime: s.toISOString(), timeZone: 'Asia/Seoul' }; end = { dateTime: e.toISOString(), timeZone: 'Asia/Seoul' }; }
  else { const n = pd(v.date); n.setDate(n.getDate() + 1); start = { date: v.date }; end = { date: ymd(n) }; }
  await api(CAL + '/calendars/' + encodeURIComponent(S.cfg.calendarId) + '/events', { method: 'POST', json: { summary: v.title, description: v.memo ? v.memo + '\n\n— ' + who() : '— ' + who(), start, end } });
}
const evDate = e => e.start.date || ymd(new Date(e.start.dateTime));
const evTime = e => e.start.dateTime ? new Date(e.start.dateTime).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' }) : '종일';

/* ---------- 입력 양식 ---------- */
const DATE = { k: 'date', l: '날짜', t: 'date', req: 1 };
const MEDIA = { k: 'media', l: '사진·동영상 (원본 그대로 드라이브에 저장돼요)', t: 'files' };
const SCHEMA = {
  photo: { name: '성장앨범 기록', fields: [DATE, { k: 'title', l: '제목', req: 1, ph: '예: 처음 뒤집은 날' }, { k: 'memo', l: '메모', t: 'textarea' }, { k: 'first', l: "'처음 해낸 날'로 표시", t: 'check' }, MEDIA] },
  diary: { name: '육아일지', fields: [DATE,
    { k: 'feedCount', l: '수유 횟수', t: 'number', half: 1 }, { k: 'feedMl', l: '총 수유량 (ml)', t: 'number', half: 1 },
    { k: 'sleep', l: '잠 잔 시간 (시간)', t: 'number', step: '0.5', half: 1 }, { k: 'poop', l: '대변 횟수', t: 'number', half: 1 },
    { k: 'meal', l: '이유식', ph: '예: 쌀미음 30g' },
    { k: 'mood', l: '컨디션', t: 'select', opts: ['좋음', '보통', '칭얼거림', '아픔'] },
    { k: 'memo', l: '메모', t: 'textarea' }] },
  growth: { name: '키·몸무게', fields: [DATE,
    { k: 'height', l: '키 (cm)', t: 'number', step: '0.1', half: 1 }, { k: 'weight', l: '몸무게 (kg)', t: 'number', step: '0.01', half: 1 },
    { k: 'head', l: '머리둘레 (cm)', t: 'number', step: '0.1' }, { k: 'memo', l: '메모', ph: '예: 6개월 영유아검진' }] },
  trip: { name: '가족여행', fields: [{ k: 'title', l: '여행 이름', req: 1, ph: '예: 첫 바다 여행' },
    { k: 'date', l: '떠난 날', t: 'date', req: 1, half: 1 }, { k: 'end', l: '돌아온 날', t: 'date', half: 1 },
    { k: 'place', l: '장소' }, { k: 'memo', l: '여행 이야기', t: 'textarea' }, MEDIA] },
  letter: { name: '편지', fields: [{ k: 'date', l: '쓴 날', t: 'date', req: 1, half: 1 }, { k: 'from', l: '보내는 사람', t: 'select', opts: ['아빠', '엄마', '할머니', '할아버지', '외할머니', '외할아버지', '이모', '삼촌', '고모'], half: 1 },
    { k: 'title', l: '제목', req: 1, ph: '예: 첫돌을 축하해' }, { k: 'text', l: '편지', t: 'textarea', rows: 10, req: 1 },
    { k: 'openDate', l: '열어볼 날 (비워두면 바로 읽을 수 있어요)', t: 'date' }] }
};
function field(f, r) {
  const v = r[f.k] ?? '', id = 'f_' + f.k, req = f.req ? ' required' : '';
  if (f.t === 'textarea') return `<label>${esc(f.l)}<textarea id="${id}" rows="${f.rows || 4}"${req} placeholder="${esc(f.ph || '')}">${esc(v)}</textarea></label>`;
  if (f.t === 'select') return `<label>${esc(f.l)}<select id="${id}">${f.opts.map(o => `<option${o === v ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select></label>`;
  if (f.t === 'check') return `<label class="chk"><input type="checkbox" id="${id}"${v ? ' checked' : ''}>${esc(f.l)}</label>`;
  if (f.t === 'files') return `<label>${esc(f.l)}<input type="file" id="${id}" accept="image/*,video/*" multiple></label>${(r.media || []).length ? `<p class="note" style="margin:-6px 0 0">이미 ${r.media.length}개가 저장돼 있어요. 새로 고르면 추가돼요.</p>` : ''}`;
  const t = f.t || 'text';
  return `<label>${esc(f.l)}<input id="${id}" type="${t}"${f.step ? ` step="${f.step}"` : ''}${t === 'number' ? ' inputmode="decimal" min="0"' : ''}${req} value="${esc(v)}" placeholder="${esc(f.ph || '')}"></label>`;
}
function fieldsHtml(fields, r) {
  let out = '', buf = [];
  fields.forEach(f => { if (f.half) { buf.push(field(f, r)); if (buf.length === 2) { out += `<div class="row2">${buf.join('')}</div>`; buf = []; } } else { if (buf.length) { out += `<div class="row2">${buf.join('')}</div>`; buf = []; } out += field(f, r); } });
  if (buf.length) out += `<div class="row2">${buf.join('')}</div>`;
  return out;
}
function openForm(type, rec) {
  const sc = SCHEMA[type];
  const r = rec ? Object.assign({}, rec) : { type, date: today() };
  if (type === 'letter' && !rec) r.from = who();
  sheet(`<form id="f" class="form" novalidate><h2>${rec ? esc(sc.name) + ' 고치기' : '새 ' + esc(sc.name)}</h2>${fieldsHtml(sc.fields, r)}
    <div class="prog" id="prog" hidden><span id="progT"></span><div class="bar"><i id="progB"></i></div></div>
    <p class="err" id="ferr"></p>
    <div class="btns"><button type="button" class="btn" data-act="close">취소</button><button class="btn pri" id="fsave">저장</button></div></form>`);
  $('#f').addEventListener('submit', async ev => {
    ev.preventDefault();
    const err = $('#ferr'); err.textContent = '';
    const out = Object.assign({}, r);
    for (const f of sc.fields) {
      if (f.t === 'files') continue;
      const el = $('#f_' + f.k);
      if (f.t === 'check') out[f.k] = el.checked;
      else if (f.t === 'number') out[f.k] = el.value === '' ? '' : Number(el.value);
      else out[f.k] = el.value.trim();
      if (f.req && (out[f.k] === '' || out[f.k] == null)) { err.textContent = `'${f.l}'을(를) 채워주세요.`; el.focus(); return; }
    }
    const files = [...(($('#f_media') || {}).files || [])];
    const btn = $('#fsave'); btn.disabled = true;
    try {
      out.media = (r.media || []).slice();
      if (files.length) $('#prog').hidden = false;
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const label = `${i + 1}/${files.length} 올리는 중 · ${file.name || ''} (${(file.size / 1048576).toFixed(1)}MB)`;
        $('#progT').textContent = label; $('#progB').style.width = '0';
        const up = await uploadOriginal(file, S.cfg.mediaId, p => { $('#progB').style.width = Math.round(p * 100) + '%'; });
        $('#progT').textContent = label + ' · 미리보기 만드는 중';
        let thumb = '';
        const tb = await makeThumb(file);
        if (tb) { const m = multipart({ name: 'thumb-' + up.id + '.jpg', parents: [S.cfg.thumbId], mimeType: 'image/jpeg' }, tb); thumb = (await api(UP + '/files?uploadType=multipart&fields=id', { method: 'POST', body: m.body, headers: m.headers })).id; }
        out.media.push({ id: up.id, thumb, mime: file.type || '', name: file.name || '' });
      }
      $('#progT').textContent = '저장 중…';
      await saveRec(out);
      closeSheet(); toast('저장했어요'); render(true);
    } catch (e) {
      if (e instanceof AuthErr) { err.textContent = '로그인이 만료됐어요. 저장을 다시 눌러주세요.'; login('').catch(() => {}); }
      else err.textContent = '저장하지 못했어요: ' + e.message;
    }
    btn.disabled = false;
  });
}
function openEventForm() {
  sheet(`<form id="ef" class="form"><h2>새 가족 일정</h2>
    <div class="chips">${['예방접종', '영유아검진', '소아과', '가족모임', '여행'].map(t => `<button type="button" class="chip" data-act="evq:${esc(t)}">${esc(t)}</button>`).join('')}</div>
    <label>일정 이름<input id="e_title" required placeholder="예: 6개월 예방접종"></label>
    <div class="row2"><label>날짜<input type="date" id="e_date" required value="${today()}"></label><label>시간 (비우면 종일)<input type="time" id="e_time"></label></div>
    <label>메모<textarea id="e_memo" rows="3" placeholder="예: 아기수첩 챙기기"></textarea></label>
    <p class="err" id="eerr"></p>
    <div class="btns"><button type="button" class="btn" data-act="close">취소</button><button class="btn pri" id="esave">일정 추가</button></div></form>`);
  $('#ef').addEventListener('submit', async ev => {
    ev.preventDefault();
    const v = { title: $('#e_title').value.trim(), date: $('#e_date').value, time: $('#e_time').value, memo: $('#e_memo').value.trim() };
    if (!v.title || !v.date) { $('#eerr').textContent = '이름과 날짜를 넣어주세요.'; return; }
    const eb = $('#esave'); eb.disabled = true;
    try { await addEvent(v); await loadEvents(); closeSheet(); toast('캘린더에 넣었어요'); render(true); }
    catch (e) { $('#eerr').textContent = e instanceof AuthErr ? '로그인이 만료됐어요. 다시 눌러주세요.' : '추가하지 못했어요: ' + e.message; if (e instanceof AuthErr) login('').catch(() => {}); }
    eb.disabled = false;
  });
}

/* ---------- 홈 사진 ---------- */
function coverRec() { return S.recs.filter(r => r.type === 'cover').sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0]; }
async function setCover(m) {
  const cur = coverRec();
  await saveRec(Object.assign({}, cur || {}, { type: 'cover', date: today(), media: [{ id: m.id, thumb: m.thumb, mime: m.mime || '', name: m.name || '' }], by: who() }));
}
function openCoverForm() {
  const pics = S.recs.filter(r => r.type === 'photo' || r.type === 'trip').sort(byDate).flatMap(r => (r.media || []).map((m, i) => ({ m, r, i }))).filter(x => x.m.thumb && !isVideo(x.m)).slice(0, 30);
  sheet(`<form id="cf" class="form"><h2>홈 사진 정하기</h2>
    <label>새 사진 올리기<input type="file" id="c_file" accept="image/*"></label>
    <div class="prog" id="cprog" hidden><span id="cprogT">올리는 중…</span><div class="bar"><i id="cprogB"></i></div></div>
    <p class="err" id="cerr"></p>
    ${pics.length ? `<p class="note" style="margin:0">또는 앨범에서 고르기</p><div class="grid3">${pics.map(x => `<button type="button" class="th" data-act="setcover:${esc(x.r.id)}:${x.i}" aria-label="이 사진으로"><img src="${PH}" alt="" data-thumb="${esc(x.m.thumb)}"></button>`).join('')}</div>` : ''}
    <div class="btns"><button type="button" class="btn" data-act="close">닫기</button><button class="btn pri" id="csave">올려서 정하기</button></div></form>`);
  $('#cf').addEventListener('submit', async ev => {
    ev.preventDefault();
    const file = ($('#c_file').files || [])[0];
    if (!file) { $('#cerr').textContent = '사진을 골라주세요.'; return; }
    const btn = $('#csave'); btn.disabled = true; $('#cprog').hidden = false;
    try {
      const up = await uploadOriginal(file, S.cfg.mediaId, p => { $('#cprogB').style.width = Math.round(p * 100) + '%'; });
      $('#cprogT').textContent = '미리보기 만드는 중…';
      const tb = await makeThumb(file);
      if (!tb) throw new Error('이 사진 형식은 미리보기를 만들 수 없어요. JPG나 PNG로 골라주세요.');
      const mp = multipart({ name: 'thumb-' + up.id + '.jpg', parents: [S.cfg.thumbId], mimeType: 'image/jpeg' }, tb);
      const t = await api(UP + '/files?uploadType=multipart&fields=id', { method: 'POST', body: mp.body, headers: mp.headers });
      await setCover({ id: up.id, thumb: t.id, mime: file.type, name: file.name });
      closeSheet(); toast('홈 사진으로 정했어요'); render(true);
    } catch (e) { $('#cerr').textContent = e instanceof AuthErr ? '로그인이 만료됐어요. 다시 눌러주세요.' : '올리지 못했어요: ' + e.message; if (e instanceof AuthErr) login('').catch(() => {}); }
    btn.disabled = false;
  });
}

/* ---------- 조각 ---------- */
const isVideo = m => /^video\//.test(m.mime || '') || /\.(mov|mp4|m4v|3gp|webm)$/i.test(m.name || '');
function thumbBtn(m, act) {
  return `<button class="th" data-act="${esc(act)}" aria-label="${isVideo(m) ? '동영상' : '사진'} 크게 보기"><img src="${PH}" alt=""${m.thumb ? ` data-thumb="${esc(m.thumb)}"` : ''}>${!m.thumb ? `<span class="noth">${isVideo(m) ? '동영상' : '사진'}</span>` : ''}${isVideo(m) ? '<span class="play">▶ 동영상</span>' : ''}</button>`;
}
function ring(days) {
  const p = Math.min(1, Math.max(0, (days - 1) / 365)), R = 92, L = 2 * Math.PI * R;
  let t = '';
  for (let i = 0; i < 12; i++) { const a = i / 12 * 2 * Math.PI - Math.PI / 2; t += `<line class="rtk" x1="${(110 + Math.cos(a) * 104).toFixed(1)}" y1="${(110 + Math.sin(a) * 104).toFixed(1)}" x2="${(110 + Math.cos(a) * 110).toFixed(1)}" y2="${(110 + Math.sin(a) * 110).toFixed(1)}"/>`; }
  const a = p * 2 * Math.PI - Math.PI / 2;
  return `<svg class="ring" viewBox="0 0 220 220" aria-hidden="true"><circle class="rbg" cx="110" cy="110" r="${R}"/><circle class="rfg" cx="110" cy="110" r="${R}" stroke-dasharray="${L.toFixed(1)}" stroke-dashoffset="${(L * (1 - p)).toFixed(1)}" transform="rotate(-90 110 110)"/>${t}<circle class="rdot" cx="${(110 + Math.cos(a) * R).toFixed(1)}" cy="${(110 + Math.sin(a) * R).toFixed(1)}" r="7"/></svg>`;
}
function empty(msg, type, label) { return `<div class="empty"><p style="margin:0 0 12px">${esc(msg)}</p>${type ? `<button class="btn pri" data-act="add:${type}">${esc(label)}</button>` : ''}</div>`; }
function evRows(list) {
  return list.map(e => { const d = pd(evDate(e)); return `<div class="ev"><div class="dt">${d.getMonth() + 1}.${d.getDate()}<small>${WK[d.getDay()]}요일</small></div><div class="t">${esc(e.summary || '(제목 없음)')}<small>${esc(evTime(e))}${srcOf(e) ? ' · ' + esc((e.extendedProperties.shared.by || '') + ' 캘린더에서 공유') : ''}</small></div><button class="btn sm" data-act="evdel:${esc(e.id)}">${srcOf(e) ? '공유 취소' : '삭제'}</button></div>`; }).join('');
}

/* ---------- 화면 ---------- */
const V = {};
V.home = () => {
  const a = ageAt(today()), td = pd(today());
  const toDol = daysBetween(td, DOL);
  const ms = [['백일', 99], ['200일', 199], ['300일', 299]].map(([n, o]) => { const d = new Date(BIRTH); d.setDate(d.getDate() + o); return { n, d }; }).concat([{ n: '첫돌', d: DOL }]);
  const nx = ms.find(x => x.d >= td);
  const pics = S.recs.filter(r => r.type === 'photo' || r.type === 'trip').sort(byDate).flatMap(r => (r.media || []).map((m, i) => ({ m, r, i }))).slice(0, 6);
  const diary = S.recs.filter(r => r.type === 'diary').sort(byDate)[0];
  const g = S.recs.filter(r => r.type === 'growth').sort(byDate)[0];
  const cv = coverRec(), cm = cv && cv.media && cv.media[0];
  const center = cm && cm.thumb
    ? `<button class="ringphoto" data-act="cover" aria-label="홈 사진 바꾸기"><img src="${PH}" alt="${esc(C.BABY_NAME || '우리 아기')} 사진" data-thumb="${esc(cm.thumb)}"></button>`
    : `<div class="ringtxt"><small>${esc(C.BABY_NAME || '우리 아기')}</small><strong>생후 ${a.m}개월</strong><span>${a.d}일 · 태어난 지 ${a.days}일</span></div>`;
  return `<section class="hero">
      <div class="ringbox">${ring(a.days)}${center}</div>
      ${cm && cm.thumb ? `<div class="agebig"><strong>생후 ${a.m}개월 ${a.d}일</strong><span>태어난 지 ${a.days}일째</span></div>` : ''}
      <button class="btn sm" data-act="cover">${cm ? '홈 사진 바꾸기' : '+ 홈 사진 정하기'}</button>
      <div class="ddays">
        <div class="dd"><small>첫돌까지</small><b>${toDol > 0 ? 'D-' + toDol : toDol === 0 ? '오늘!' : 'D+' + (-toDol)}</b><em>${fmt(ymd(DOL))}</em></div>
        <div class="dd"><small>${nx && nx.n !== '첫돌' ? '다음 기념일 · ' + nx.n : '키·몸무게'}</small>${nx && nx.n !== '첫돌' ? `<b>D-${daysBetween(td, nx.d)}</b><em>${fmt(ymd(nx.d))}</em>` : g ? `<b>${esc(g.height || '-')}cm</b><em>${esc(g.weight || '-')}kg · ${fmt(g.date)}</em>` : '<b>-</b><em>성장 기록을 넣어주세요</em>'}</div>
      </div></section>
    <section class="card"><div class="head"><h2>다가오는 일정</h2><a href="#calendar">전체</a></div>${S.calErr ? `<p class="note">캘린더를 불러오지 못했어요.</p>` : S.events.length ? evRows(S.events.slice(0, 3)) : '<p class="note">앞으로 넉 달 동안 잡힌 일정이 없어요.</p>'}</section>
    <section class="card"><div class="head"><h2>최근 사진</h2><a href="#album">앨범</a></div>${pics.length ? `<div class="grid3">${pics.map(x => thumbBtn(x.m, `media:${x.r.id}:${x.i}`)).join('')}</div>` : '<p class="note">아직 사진이 없어요.</p>'}<div class="btns" style="margin-top:12px"><button class="btn pri" data-act="add:photo">+ 사진 올리기</button></div></section>
    <section class="card"><div class="head"><h2>성장 그래프 · 키</h2><a href="#growth">전체</a></div>${compareText('height', 'cm') || '<p class="note" style="margin:0 0 6px">키·몸무게를 넣으면 또래 평균과 비교해 드려요.</p>'}<div class="fig" style="height:180px"><svg id="gHome"></svg></div>${LEGEND}<div class="btns" style="margin-top:12px"><button class="btn" data-act="add:growth">+ 키·몸무게</button></div></section>`;
};
V.album = () => {
  const recs = S.recs.filter(r => r.type === 'photo').sort(byDate);
  const firsts = recs.filter(r => r.first).sort((a, b) => -byDate(a, b));
  const groups = new Map();
  recs.forEach(r => { const k = ageAt(r.date).m; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
  return `<div class="head"><h1>성장앨범</h1><button class="btn pri" data-act="add:photo">+ 사진 올리기</button></div>
    ${firsts.length ? `<section class="card"><h2>처음 해낸 날들</h2><ol class="firsts">${firsts.map(r => `<li><span class="when">${ageAt(r.date).m}개월</span><span>${esc(r.title)} <small class="by">${fmt(r.date)}</small></span></li>`).join('')}</ol></section>` : ''}
    ${recs.length ? [...groups].map(([m, list]) => `<h2 class="mh">생후 ${m}개월</h2>${list.map(r => `<article class="card"><button class="rh" data-act="open:${esc(r.id)}"><b>${esc(r.title)}</b><small>${fmt(r.date)} · ${esc(r.by || '')}</small></button>${(r.media || []).length ? `<div class="grid3">${r.media.slice(0, 9).map((x, i) => thumbBtn(x, `media:${r.id}:${i}`)).join('')}</div>` : ''}${r.memo ? `<p class="memo">${esc(r.memo)}</p>` : ''}</article>`).join('')}`).join('')
      : empty('첫 사진을 올려보세요. 원본은 아빠 구글 드라이브에 그대로 저장돼요.', 'photo', '+ 사진 올리기')}`;
};
function diaryRow(r) {
  const c = [];
  if (r.feedCount !== '' && r.feedCount != null) c.push('수유 ' + r.feedCount + '회');
  if (r.feedMl) c.push(r.feedMl + 'ml');
  if (r.sleep) c.push('잠 ' + r.sleep + '시간');
  if (r.poop !== '' && r.poop != null) c.push('대변 ' + r.poop + '회');
  if (r.meal) c.push('이유식 ' + r.meal);
  if (r.mood) c.push(r.mood);
  return `<button class="rh drow" data-act="open:${esc(r.id)}" style="display:grid"><span class="d"><b>${fmt(r.date)} (${WK[pd(r.date).getDay()]})</b><small>${esc(ageLabel(r.date))}</small></span>${c.length ? `<span class="chips">${c.map(x => `<span class="chip">${esc(x)}</span>`).join('')}</span>` : ''}${r.memo ? `<span class="memo">${esc(r.memo)}</span>` : ''}<span class="by">${esc(r.by || '')} 씀</span></button>`;
}
V.diary = () => {
  const recs = S.recs.filter(r => r.type === 'diary').sort(byDate);
  return `<div class="head"><h1>육아일지</h1><button class="btn pri" data-act="add:diary">+ 일지 쓰기</button></div>
    ${recs.length ? `<div class="list">${recs.map(r => `<article class="card">${diaryRow(r)}</article>`).join('')}</div>` : empty('수유, 잠, 이유식, 컨디션을 하루에 한 번씩 남겨보세요.', 'diary', '+ 첫 일지 쓰기')}`;
};
V.growth = () => {
  const recs = S.recs.filter(r => r.type === 'growth').sort(byDate);
  return `<div class="head"><h1>성장 그래프</h1><button class="btn pri" data-act="add:growth">+ 키·몸무게</button></div>
    <p class="note" style="margin:0">회색 띠는 같은 개월 수 남자아이 100명 중 3번째~97번째 범위, 점선은 평균(중앙값)이에요. 세로선은 오늘이에요.</p>
    <section class="card"><h2>키 (cm)</h2>${compareText('height', 'cm')}<div class="fig"><svg id="gH"></svg></div>${LEGEND}</section>
    <section class="card"><h2>몸무게 (kg)</h2>${compareText('weight', 'kg')}<div class="fig"><svg id="gW"></svg></div>${LEGEND}</section>
    <section class="card"><h2>머리둘레 (cm)</h2><div class="fig"><svg id="gC"></svg></div><p class="note" style="margin:6px 0 0">머리둘레는 우리 아기 기록만 보여줘요.</p></section>
    <p class="note">기준: WHO 아동 성장 표준(남아, 0~24개월). 참고용이에요. 정확한 판단은 영유아검진에서 받으세요.</p>
    ${recs.length ? `<section class="card"><h2>기록</h2><div class="scroll"><table><thead><tr><th>날짜</th><th>월령</th><th>키</th><th>몸무게</th><th>머리</th></tr></thead><tbody>${recs.map(r => `<tr data-act="open:${esc(r.id)}" style="cursor:pointer"><td>${fmt(r.date)}</td><td>${ageAt(r.date).m}개월</td><td>${esc(r.height || '-')}</td><td>${esc(r.weight || '-')}</td><td>${esc(r.head || '-')}</td></tr>`).join('')}</tbody></table></div></section>` : ''}`;
};
function mineRows() {
  const shared = new Map(S.events.filter(srcOf).map(e => [srcOf(e), e.id]));
  return S.mine.map(e => { const d = pd(evDate(e)); const fam = shared.get(e.id);
    return `<div class="ev"><div class="dt">${d.getMonth() + 1}.${d.getDate()}<small>${WK[d.getDay()]}요일</small></div><div class="t">${esc(e.summary || '(제목 없음)')}<small>${esc(evTime(e))}${fam ? ' · 가족에게 공유됨' : ''}</small></div>${fam ? `<button class="btn sm" data-act="unshare:${esc(fam)}">공유 취소</button>` : `<button class="btn sm pri" data-act="share:${esc(e.id)}">공유</button>`}</div>`; }).join('');
}
V.calendar = () => {
  const groups = new Map();
  S.events.forEach(e => { const d = pd(evDate(e)); const k = `${d.getFullYear()}년 ${d.getMonth() + 1}월`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); });
  return `<div class="head"><h1>가족 일정</h1><button class="btn pri" data-act="addev">+ 일정 추가</button></div>
    <p class="note" style="margin:0">아래 <b>가족 일정</b>은 아빠·엄마 둘 다 봐요. 개인 캘린더 일정은 맨 아래에서 골라서 공유할 수 있어요.</p>
    ${S.calErr ? `<div class="empty">캘린더를 불러오지 못했어요: ${esc(S.calErr)}</div>` : S.events.length ? [...groups].map(([k, list]) => `<section class="card"><h2>${esc(k)}</h2>${evRows(list)}</section>`).join('') : empty('앞으로 넉 달 동안 잡힌 일정이 없어요.', '', '')}
    <section class="card mine"><h2>내 구글 캘린더 <small class="by">나만 보여요</small></h2>
      <p class="note" style="margin:0 0 6px">${esc(who())} 개인 캘린더 일정이에요. <b>공유</b>를 누른 일정만 '${esc(C.CALENDAR_NAME || '우리 가족 일정')}'에 복사돼서 ${who() === '아빠' ? '엄마' : '아빠'}도 볼 수 있어요.</p>
      ${S.mineErr ? `<p class="note">개인 캘린더를 불러오지 못했어요: ${esc(S.mineErr)}</p>` : S.mine.length ? mineRows() : '<p class="note">앞으로 넉 달 동안 개인 일정이 없어요.</p>'}</section>
    <a class="btn" style="display:inline-flex;align-items:center;justify-content:center;text-decoration:none;color:var(--ink)" href="https://calendar.google.com/calendar/r" target="_blank" rel="noopener">구글 캘린더 열기</a>`;
};
V.trip = () => {
  const recs = S.recs.filter(r => r.type === 'trip').sort(byDate);
  return `<div class="head"><h1>가족여행</h1><button class="btn pri" data-act="add:trip">+ 여행 기록</button></div>
    ${recs.length ? `<div class="list">${recs.map(r => `<button class="trip" data-act="open:${esc(r.id)}">${r.media && r.media[0] && r.media[0].thumb ? `<span class="th"><img src="${PH}" alt="" data-thumb="${esc(r.media[0].thumb)}"></span>` : `<span class="th"><span class="noth">${r.media && r.media.length ? '동영상' : '사진 없음'}</span></span>`}<span><b>${esc(r.title)}</b><small>${fmt(r.date)}${r.end && r.end !== r.date ? ' ~ ' + fmt(r.end) : ''}${r.place ? ' · ' + esc(r.place) : ''}</small><small>${esc(ageLabel(r.date))} · 사진 ${(r.media || []).length}장</small></span></button>`).join('')}</div>` : empty('아기와 함께한 첫 나들이부터 남겨보세요.', 'trip', '+ 여행 기록')}`;
};
V.letter = () => {
  const recs = S.recs.filter(r => r.type === 'letter').sort(byDate);
  return `<div class="head"><h1>편지함</h1><button class="btn pri" data-act="add:letter">+ 편지 쓰기</button></div>
    <p class="note" style="margin:0">'열어볼 날'을 정하면 그날까지 봉투가 닫혀 있어요. 첫돌이나 스무 살 생일에 열어볼 편지를 써보세요.</p>
    ${recs.length ? `<div class="list">${recs.map(r => { const sealed = r.openDate && r.openDate > today(); return `<button class="env" data-act="open:${esc(r.id)}">${sealed ? `<span class="seal">${fmt(r.openDate)}에 열기</span>` : ''}<b>${esc(r.title)}</b><small>${esc(r.from || '')}${josa(r.from || '가')} · ${fmt(r.date)}</small></button>`; }).join('')}</div>` : empty('아기에게 첫 편지를 써보세요.', 'letter', '+ 편지 쓰기')}`;
};
V.more = () => `<h1>더보기</h1>
  <div class="menu">
    <a href="#diary">육아일지 <small>${S.recs.filter(r => r.type === 'diary').length}개</small></a>
    <a href="#trip">가족여행 <small>${S.recs.filter(r => r.type === 'trip').length}개</small></a>
    <a href="#letter">편지함 <small>${S.recs.filter(r => r.type === 'letter').length}통</small></a>
    ${S.cfg ? `<a href="https://drive.google.com/drive/folders/${esc(S.cfg.rootId)}" target="_blank" rel="noopener">드라이브 폴더 열기 <small>사진·동영상 원본</small></a>` : ''}
    <button data-act="reload">새로 불러오기 <small>다른 폰에서 쓴 기록 확인</small></button>
    <button data-act="logout">로그아웃 <small>${esc(S.email)}</small></button>
  </div>
  <p class="note">생일 ${fmt(C.BIRTHDAY)} 기준으로 월령을 계산해요. 로그인은 등록된 두 계정만 할 수 있어요.</p>`;

function detail(r) {
  const sc = SCHEMA[r.type]; if (!sc) return;
  let body = '';
  if (r.type === 'letter') {
    const sealed = r.openDate && r.openDate > today() && !S.peek[r.id];
    body = sealed
      ? `<div class="empty"><p style="margin:0 0 12px">${fmt(r.openDate)}에 열어보기로 한 편지예요.<br>${esc(r.from || '')}${josa(r.from || '가')} ${fmt(r.date)}에 썼어요.</p><button class="btn" data-act="peek:${esc(r.id)}">그래도 지금 열어보기</button></div>`
      : `<div class="letter"><p>사랑하는 ${esc(C.BABY_NAME || '우리 아기')}에게</p><p class="ltext">${esc(r.text)}</p><p class="from">${fmt(r.date)} ${esc(r.from || '')}${josa(r.from || '가')}</p></div>`;
  } else {
    const rows = sc.fields.filter(f => !['media', 'title', 'first'].includes(f.k) && r[f.k] !== '' && r[f.k] != null && r[f.k] !== false)
      .map(f => `<dt>${esc(f.l.replace(/ \(.*\)$/, ''))}</dt><dd>${f.t === 'date' ? fmt(r[f.k]) : esc(r[f.k])}</dd>`).join('');
    body = `<dl><dt>월령</dt><dd>${esc(ageLabel(r.date))}</dd>${rows}<dt>쓴 사람</dt><dd>${esc(r.by || '')}</dd></dl>`;
    if ((r.media || []).length) body += `<div class="grid3">${r.media.map((m, i) => thumbBtn(m, `media:${r.id}:${i}`)).join('')}</div>`;
  }
  sheet(`<h2>${esc(r.title || sc.name + ' · ' + fmt(r.date))}</h2>${body}
    <div class="btns"><button class="btn danger" data-act="del:${esc(r.id)}">삭제</button><button class="btn" data-act="edit:${esc(r.id)}">고치기</button><button class="btn pri" data-act="close">닫기</button></div>`);
}
const LB = { list: [], i: 0, seq: 0 };
function mediaList(r) {
  const recs = r.type === 'photo' ? S.recs.filter(x => x.type === 'photo').sort(byDate) : [r];
  return recs.flatMap(x => (x.media || []).map((m, j) => ({ r: x, m, j })));
}
function openMedia(r, i) {
  const list = mediaList(r); if (!list.length) return;
  LB.list = list; LB.i = Math.max(0, list.findIndex(x => x.r.id === r.id && x.j === i));
  $('#lb').hidden = false; showLB();
}
function stepLB(d) { const n = LB.i + d; if (n < 0 || n >= LB.list.length) return; LB.i = n; showLB(); }
async function showLB() {
  const lb = $('#lb'); const it = LB.list[LB.i]; if (!it) return;
  const { r, m, j } = it, seq = ++LB.seq, total = LB.list.length;
  const driveUrl = 'https://drive.google.com/file/d/' + encodeURIComponent(m.id) + '/view';
  const bar = `<div class="bar2">${isVideo(m) ? `<button class="btn" data-act="play:${esc(m.id)}">여기서 재생</button>` : (m.thumb && r.type !== 'cover' ? `<button class="btn" data-act="setcover:${esc(r.id)}:${j}">홈 사진으로</button>` : '')}<a class="btn" style="display:inline-flex;align-items:center;text-decoration:none;color:var(--ink)" href="${driveUrl}" target="_blank" rel="noopener">드라이브에서 ${isVideo(m) ? '재생' : '원본 보기'}</a><button class="btn pri" data-act="lbclose">닫기</button></div>`;
  lb.innerHTML = `<div class="lbtop"><span>${LB.i + 1} / ${total}</span><b>${esc(r.title || '')}</b><small>${fmt(r.date)}${r.date ? ' · ' + esc(ageLabel(r.date)) : ''}</small></div>
    <div class="stage" id="lbStage"><p class="msg">불러오는 중…</p></div>
    ${LB.i > 0 ? '<button class="lbnav prev" data-act="lbprev" aria-label="이전 사진">‹</button>' : ''}${LB.i < total - 1 ? '<button class="lbnav next" data-act="lbnext" aria-label="다음 사진">›</button>' : ''}${bar}`;
  const put = html => { if (seq === LB.seq && !lb.hidden) $('#lbStage').innerHTML = html; };
  try {
    if (m.thumb) { const t = await blobUrl(m.thumb); put(`<img src="${t}" alt="${esc(r.title || '')}">`); }
    if (isVideo(m)) { if (!m.thumb) put('<p class="msg">미리보기가 없는 동영상이에요. 아래 버튼으로 재생하세요.</p>'); }
    else { const src = await blobUrl(m.id); put(`<img src="${src}" alt="${esc(r.title || '')}">`); }
  } catch (e) { put('<p class="msg">사진을 불러오지 못했어요. 드라이브에서 열어보세요.</p>'); }
  [LB.i - 1, LB.i + 1].forEach(k => { const n = LB.list[k]; if (n && n.m.thumb) blobUrl(n.m.thumb).catch(() => {}); });
}
{
  let sx = 0, sy = 0;
  const lbEl = document.getElementById('lb');
  lbEl.addEventListener('touchstart', e => { const t = e.changedTouches[0]; sx = t.clientX; sy = t.clientY; }, { passive: true });
  lbEl.addEventListener('touchend', e => { const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy; if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && !lbEl.querySelector('video')) stepLB(dx < 0 ? 1 : -1); }, { passive: true });
}

/* ---------- 그래프 ---------- */
// WHO 성장 기준 (남아, 0~24개월) — 3rd / 50th(중앙값) / 97th 백분위
const WHO = {
  height: { p3: [46.3,51.1,54.7,57.6,60.0,61.9,63.6,65.1,66.5,67.7,69.0,70.2,71.3,72.4,73.4,74.4,75.4,76.3,77.2,78.1,78.9,79.7,80.5,81.3,82.1],
            p50: [49.9,54.7,58.4,61.4,63.9,65.9,67.6,69.2,70.6,72.0,73.3,74.5,75.7,76.9,78.0,79.1,80.2,81.2,82.3,83.2,84.2,85.1,86.0,86.9,87.8],
            p97: [53.4,58.4,62.2,65.3,67.8,69.9,71.6,73.2,74.7,76.2,77.6,78.9,80.2,81.5,82.7,83.9,85.1,86.2,87.3,88.4,89.5,90.5,91.6,92.6,93.6] },
  weight: { p3: [2.5,3.4,4.4,5.1,5.6,6.1,6.4,6.7,7.0,7.2,7.5,7.7,7.8,8.0,8.2,8.4,8.5,8.7,8.9,9.0,9.2,9.3,9.5,9.7,9.8],
            p50: [3.3,4.5,5.6,6.4,7.0,7.5,7.9,8.3,8.6,8.9,9.2,9.4,9.6,9.9,10.1,10.3,10.5,10.7,10.9,11.1,11.3,11.5,11.8,12.0,12.2],
            p97: [4.3,5.7,7.0,7.9,8.6,9.2,9.7,10.2,10.5,10.9,11.2,11.5,11.8,12.1,12.4,12.7,12.9,13.2,13.5,13.7,14.0,14.3,14.5,14.8,15.1] }
};
const MD = 30.4375;
function refAt(key, months, p) { const a = WHO[key][p]; if (months <= 0) return a[0]; if (months >= 24) return a[24]; const i = Math.floor(months), f = months - i; return a[i] + (a[i + 1] - a[i]) * f; }
function growthPts(key) {
  return S.recs.filter(r => r.type === 'growth' && Number(r[key]) > 0 && pd(r.date) && pd(r.date) >= BIRTH)
    .map(r => ({ x: daysBetween(BIRTH, pd(r.date)) / MD, y: Number(r[key]) })).sort((a, b) => a.x - b.x);
}
function compareText(key, unit) {
  const pts = growthPts(key); if (!pts.length || !WHO[key]) return '';
  const p = pts[pts.length - 1]; if (p.x > 24) return '';
  const med = refAt(key, p.x, 'p50'), lo = refAt(key, p.x, 'p3'), hi = refAt(key, p.x, 'p97');
  const d = p.y - med, dec = key === 'weight' ? 1 : 1;
  const diff = Math.abs(d) < (key === 'weight' ? 0.05 : 0.05) ? '또래 평균과 같아요' : `또래 평균 ${med.toFixed(dec)}${unit}보다 ${Math.abs(d).toFixed(dec)}${unit} ${d > 0 ? (key === 'weight' ? '더 나가요' : '커요') : (key === 'weight' ? '덜 나가요' : '작아요')}`;
  const band = p.y < lo ? '또래 범위(3~97%)보다 아래쪽이에요. 다음 검진 때 선생님께 여쭤보세요.' : p.y > hi ? '또래 범위(3~97%)보다 위쪽이에요. 다음 검진 때 선생님께 여쭤보세요.' : '또래 범위(3~97%) 안에 있어요.';
  return `<p class="cmp"><b>${esc(p.y)}${unit}</b> (생후 ${Math.floor(p.x)}개월) · ${diff}<br><span>${band}</span></p>`;
}
function chart(svg, key, dec) {
  if (!svg) return;
  const W = svg.clientWidth, H = svg.clientHeight; if (!W) return;
  const pts = growthPts(key), ref = WHO[key];
  if (!pts.length && !ref) { svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" class="emptyt">기록을 넣으면 그래프가 그려져요</text>`; return; }
  const pl = 40, pr = 14, pt = 14, pb = 28;
  const nowM = Math.max(0, daysBetween(BIRTH, pd(today())) / MD);
  let x1 = Math.max(12, Math.ceil(Math.max(nowM, pts.length ? pts[pts.length - 1].x : 0) + 2));
  if (ref) x1 = Math.min(24, x1);
  let ys = pts.map(p => p.y);
  if (ref) { for (let m = 0; m <= x1; m++) ys.push(ref.p3[m], ref.p97[m]); }
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  const pad = (y1 - y0) * 0.06 || 1; y0 -= pad; y1 += pad;
  const X = x => pl + x / x1 * (W - pl - pr), Y = y => pt + (1 - (y - y0) / (y1 - y0)) * (H - pt - pb);
  let g = '';
  for (let i = 0; i <= 4; i++) { const v = y0 + (y1 - y0) * i / 4, yy = Y(v); g += `<line class="gl" x1="${pl}" x2="${W - pr}" y1="${yy}" y2="${yy}"/><text class="tk" x="${pl - 6}" y="${yy + 4}" text-anchor="end">${v.toFixed(dec)}</text>`; }
  const step = W < 400 ? (x1 > 12 ? 6 : 3) : (x1 > 12 ? 3 : 2);
  for (let m = 0; m <= x1; m += step) g += `<text class="tk" x="${X(m)}" y="${H - 8}" text-anchor="middle">${m}개월</text>`;
  if (ref) {
    const ms = []; for (let m = 0; m <= x1; m++) ms.push(m);
    g += `<path class="band" d="${ms.map((m, i) => (i ? 'L' : 'M') + X(m).toFixed(1) + ' ' + Y(ref.p97[m]).toFixed(1)).join('')}${ms.slice().reverse().map(m => 'L' + X(m).toFixed(1) + ' ' + Y(ref.p3[m]).toFixed(1)).join('')}Z"/>`;
    g += `<path class="med" d="${ms.map((m, i) => (i ? 'L' : 'M') + X(m).toFixed(1) + ' ' + Y(ref.p50[m]).toFixed(1)).join('')}"/>`;
    g += `<line class="now" x1="${X(nowM)}" x2="${X(nowM)}" y1="${pt}" y2="${H - pb}"/>`;
  }
  if (pts.length) {
    g += `<path class="ln" d="${pts.map((p, i) => (i ? 'L' : 'M') + X(p.x).toFixed(1) + ' ' + Y(p.y).toFixed(1)).join('')}"/>`;
    g += pts.map(p => `<circle class="pt" cx="${X(p.x)}" cy="${Y(p.y)}" r="4.5"/>`).join('');
    const last = pts[pts.length - 1], lx = X(last.x), right = lx > W - 60;
    g += `<text class="lv" x="${right ? lx - 8 : lx + 8}" y="${Y(last.y) - 10}" text-anchor="${right ? 'end' : 'start'}">${esc(last.y)}</text>`;
  } else g += `<text x="${(pl + W) / 2}" y="${pt + 18}" text-anchor="middle" class="emptyt">우리 아기 기록을 넣으면 함께 그려져요</text>`;
  svg.innerHTML = g;
}
const LEGEND = '<div class="legend"><span><i class="lg-me"></i>우리 아기</span><span><i class="lg-med"></i>또래 평균</span><span><i class="lg-band"></i>또래 범위(3~97%)</span></div>';
function drawCharts() { chart($('#gH'), 'height', 1); chart($('#gW'), 'weight', 1); chart($('#gC'), 'head', 1); chart($('#gHome'), 'height', 0); }
let rsT; window.addEventListener('resize', () => { clearTimeout(rsT); rsT = setTimeout(drawCharts, 150); });

/* ---------- 라우터 ---------- */
function render(keepScroll) {
  const v = (location.hash || '#home').slice(1);
  const fn = V[v] || V.home;
  $('#view').innerHTML = fn();
  hydrate($('#view'));
  document.querySelectorAll('.nav a').forEach(a => { const h = a.getAttribute('href').slice(1); a.classList.toggle('on', h === v || (h === 'more' && ['diary', 'trip', 'letter', 'more'].includes(v))); });
  requestAnimationFrame(drawCharts);
  if (!keepScroll) window.scrollTo(0, 0);
}
window.addEventListener('hashchange', () => { if (!$('#app').hidden) render(); });

/* ---------- 클릭 ---------- */
document.addEventListener('click', async ev => {
  const el = ev.target.closest('[data-act]');
  if (ev.target === $('#sheetWrap')) { closeSheet(); return; }
  if (!el) return;
  const act = el.dataset.act; if (!act) return;
  const [cmd, a1, a2] = act.split(':');
  const rec = id => S.recs.find(r => r.id === id);
  if (['add', 'edit', 'addev', 'del', 'evdel', 'reload', 'media', 'cover', 'setcover', 'share', 'unshare'].includes(cmd)) refreshIfNeeded();
  if (cmd === 'close') closeSheet();
  else if (cmd === 'add') openForm(a1);
  else if (cmd === 'open') { const r = rec(a1); if (r) detail(r); }
  else if (cmd === 'edit') { const r = rec(a1); if (r) openForm(r.type, r); }
  else if (cmd === 'peek') { S.peek[a1] = 1; const r = rec(a1); if (r) detail(r); }
  else if (cmd === 'media') { const r = rec(a1); if (r) openMedia(r, Number(a2)); }
  else if (cmd === 'lbclose') { $('#lb').hidden = true; $('#lb').innerHTML = ''; LB.seq++; }
  else if (cmd === 'lbprev') stepLB(-1);
  else if (cmd === 'lbnext') stepLB(1);
  else if (cmd === 'play') {
    el.disabled = true; el.textContent = '받는 중…';
    try { const u = await blobUrl(a1); $('#lbStage').innerHTML = `<video src="${u}" controls autoplay playsinline></video>`; el.remove(); }
    catch (e) { el.textContent = '재생하지 못했어요'; }
  }
  else if (cmd === 'del' || cmd === 'evdel') {
    if (!el.dataset.sure) { el.dataset.sure = '1'; const t = el.textContent; el.textContent = '정말 지울까요?'; setTimeout(() => { if (el.isConnected) { delete el.dataset.sure; el.textContent = t; } }, 4000); return; }
    el.disabled = true;
    try {
      if (cmd === 'del') { await delRec(a1); closeSheet(); toast('지웠어요 (드라이브 휴지통에서 되살릴 수 있어요)'); }
      else { await api(CAL + '/calendars/' + encodeURIComponent(S.cfg.calendarId) + '/events/' + encodeURIComponent(a1), { method: 'DELETE' }); S.events = S.events.filter(e => e.id !== a1); toast('일정을 지웠어요'); }
      render(true);
    } catch (e) { el.disabled = false; toast(e instanceof AuthErr ? '로그인이 만료됐어요. 다시 눌러주세요.' : (e.status === 403 ? '이 기록을 쓴 사람 계정에서 지워주세요.' : '지우지 못했어요: ' + e.message)); if (e instanceof AuthErr) login('').catch(() => {}); }
  }
  else if (cmd === 'addev') openEventForm();
  else if (cmd === 'cover') openCoverForm();
  else if (cmd === 'share' || cmd === 'unshare') {
    el.disabled = true; el.textContent = cmd === 'share' ? '공유 중…' : '취소 중…';
    try {
      if (cmd === 'share') { const src = S.mine.find(e => e.id === a1); if (src) await shareEvent(src); }
      else await api(CAL + '/calendars/' + encodeURIComponent(S.cfg.calendarId) + '/events/' + encodeURIComponent(a1), { method: 'DELETE' });
      await loadEvents(); toast(cmd === 'share' ? '가족 일정에 공유했어요' : '공유를 취소했어요'); render(true);
    } catch (e) { el.disabled = false; el.textContent = cmd === 'share' ? '공유' : '공유 취소'; toast(e instanceof AuthErr ? '로그인이 만료됐어요. 다시 눌러주세요.' : '하지 못했어요: ' + e.message); if (e instanceof AuthErr) login('').catch(() => {}); }
  }
  else if (cmd === 'setcover') {
    const r = rec(a1), m = r && (r.media || [])[Number(a2)]; if (!m) return;
    el.disabled = true;
    try { await setCover(m); closeSheet(); $('#lb').hidden = true; $('#lb').innerHTML = ''; toast('홈 사진으로 정했어요'); if ((location.hash || '#home') === '#home') render(true); else location.hash = '#home'; }
    catch (e) { el.disabled = false; toast(e instanceof AuthErr ? '로그인이 만료됐어요. 다시 눌러주세요.' : '바꾸지 못했어요: ' + e.message); if (e instanceof AuthErr) login('').catch(() => {}); }
  }
  else if (cmd === 'evq') { $('#e_title').value = a1; $('#e_title').focus(); }
  else if (cmd === 'reload') { setStatus('불러오는 중…'); try { await Promise.all([loadRecs(), loadMine(), loadEvents().catch(e => { S.calErr = e.message; })]); toast('새로 불러왔어요'); render(true); } catch (e) { onErr(e); } setStatus(''); }
  else if (cmd === 'logout') {
    try { google.accounts.oauth2.revoke(S.token, () => {}); } catch (e) {}
    ['tok', 'cfg', 'recs'].forEach(k => ls.del(k)); S.token = null; S.recs = []; S.events = []; S.cfg = null;
    showLogin('로그아웃했어요.');
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeSheet(); $('#lb').hidden = true; }
  else if (!$('#lb').hidden && e.key === 'ArrowLeft') stepLB(-1);
  else if (!$('#lb').hidden && e.key === 'ArrowRight') stepLB(1);
});

/* ---------- 시작 ---------- */
function onErr(e) {
  if (e instanceof AuthErr) { showLogin('로그인이 만료됐어요. 다시 로그인해 주세요.'); return; }
  setStatus(''); toast(e.message || '문제가 생겼어요.');
  console.error(e);
}
async function start() {
  const u = await api('https://www.googleapis.com/oauth2/v3/userinfo');
  const email = low(u.email);
  const h = await sha(email);
  S.role = h === C.OWNER_HASH ? '아빠' : h === C.PARTNER_HASH ? '엄마' : '';
  if (!S.role) {
    try { google.accounts.oauth2.revoke(S.token, () => {}); } catch (e) {}
    S.token = null; ls.del('tok');
    showLogin(`등록된 가족 계정이 아니에요 (${email}). 아빠나 엄마 계정으로 로그인해 주세요.`);
    return;
  }
  if (ls.get('email', '') !== email) { ls.del('cfg'); ls.del('recs'); }
  S.email = email; ls.set('email', email);
  S.recs = recsFromCache();
  showApp(); render(); setStatus('불러오는 중…');
  try { await setup(); }
  catch (e) { if (e instanceof AuthErr) throw e; showLogin(e.message); return; }
  await Promise.all([loadRecs(), loadMine(), loadEvents().catch(e => { if (e instanceof AuthErr) throw e; S.calErr = e.message; })]);
  setStatus(''); render(true);
}
$('#loginBtn').addEventListener('click', async () => {
  if (!tc) return;
  $('#loginMsg').textContent = '로그인 창을 확인해 주세요…';
  try { await login(ls.get('email', '') ? '' : 'consent'); await start(); }
  catch (e) { if (e instanceof AuthErr) showLogin('로그인하지 못했어요. 다시 시도해 주세요.'); else showLogin(e.message); }
});
(async () => {
  showLogin();
  if (!C.CLIENT_ID || !C.OWNER_HASH) { $('#loginBtn').disabled = true; $('#loginMsg').textContent = '설정 파일(config.js)에 클라이언트 ID와 이메일을 넣어야 로그인할 수 있어요.'; return; }
  try { await initGIS(); } catch (e) { $('#loginMsg').textContent = e.message; return; }
  const t = ls.get('tok', null);
  if (t && t.e > Date.now()) { S.token = t.t; S.exp = t.e; try { await start(); } catch (e) { onErr(e); } }
})();
})();
