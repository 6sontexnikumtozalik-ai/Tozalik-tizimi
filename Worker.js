const GROUP_PASSWORDS = {
  '1': 'a7K9m2', '2': 'x3P8q5', '3': 'b9R2v7', '4': 'c5T6n8',
  '5': 'd2W4h9', '6': 'e8Y3f1', '7': 'g6U5d2', '8': 'h4J9c3',
  '9': 'j1K7b6', '10': 'k9L2e8', '11': 'l5Z8a4', '12': 'f3Q8x1',
  '13': 'y6L2w9', '14': 'p4N7z3', '15': 'r8M3k6', '16': 't1B9j5',
  '17': 'u7C2g4', '18': 'v5H8s7', '19': 'w2D6l9', '20': 'z9F4a1',
  '21': 'm3G7p5', '22': 'n8S2c6'
};

const ADMIN_LOGIN = 'admin';
const ADMIN_PASSWORD = 'Abu707';
const SESSION_TTL = 60 * 60 * 24 * 7;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const LOGO_URL = '[LOGO_URL_BU_YERGA]';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS'
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (!url.pathname.startsWith('/api/')) {
      return new Response(APP_HTML, {
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }

    try {
      return await handleApi(request, env, url);
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : 'Kutilmagan xatolik yuz berdi.' }, 500);
    }
  }
};

async function handleApi(request, env, url) {
  if (url.pathname === '/api/login' && request.method === 'POST') {
    return login(request, env);
  }

  const session = await getSession(request, env);
  if (!session) {
    return json({ error: 'Sessiya topilmadi. Qayta kiring.' }, 401);
  }

  if (url.pathname === '/api/me' && request.method === 'GET') {
    return json({ session });
  }

  if (url.pathname === '/api/summary' && request.method === 'GET') {
    return getSummary(env);
  }

  if (url.pathname === '/api/reports' && request.method === 'GET') {
    const requestedGroup = url.searchParams.get('group');
    const group = session.role === 'admin' ? requestedGroup : session.group;
    return getReports(env, group);
  }

  if (url.pathname === '/api/reports' && request.method === 'POST') {
    return uploadReport(request, env, session);
  }

  const scoreMatch = url.pathname.match(/^\/api\/reports\/([^/]+)\/score$/);
  if (scoreMatch && request.method === 'PATCH') {
    return scoreReport(request, env, session, scoreMatch[1]);
  }

  const deleteMatch = url.pathname.match(/^\/api\/reports\/([^/]+)$/);
  if (deleteMatch && request.method === 'DELETE') {
    return deleteReport(env, session, deleteMatch[1]);
  }

  return json({ error: 'So‘ralgan manzil topilmadi.' }, 404);
}

async function login(request, env) {
  const body = await request.json().catch(() => null);
  const loginValue = String(body?.login || '').trim();
  const password = String(body?.password || '');

  let session;
  if (loginValue === ADMIN_LOGIN && password === ADMIN_PASSWORD) {
    session = { role: 'admin', name: 'Admin' };
  } else if (GROUP_PASSWORDS[loginValue] && GROUP_PASSWORDS[loginValue] === password) {
    session = { role: 'group', group: loginValue, name: loginValue + '-guruh' };
  } else {
    return json({ error: 'Guruh raqami yoki parol noto‘g‘ri.' }, 401);
  }

  const token = crypto.randomUUID() + '-' + crypto.randomUUID();
  await env.DATA_KV.put('session:' + token, JSON.stringify(session), { expirationTtl: SESSION_TTL });
  return json({ token, session });
}

async function getSession(request, env) {
  const authorization = request.headers.get('Authorization') || '';
  if (!authorization.startsWith('Bearer ')) return null;
  const token = authorization.slice(7).trim();
  if (!token) return null;
  const value = await env.DATA_KV.get('session:' + token, 'json');
  return value || null;
}

async function getSummary(env) {
  const reports = await readReports(env);
  const groups = Array.from({ length: 22 }, (_, index) => {
    const group = String(index + 1);
    const groupReports = reports.filter((report) => report.group === group);
    const scored = groupReports.filter((report) => Number.isInteger(report.score));
    const latestScore = scored.length ? scored[scored.length - 1].score : null;

    return {
      group,
      label: group + '-guruh',
      photoCount: groupReports.length,
      score: latestScore
    };
  });

  return json({ groups });
}

async function getReports(env, group) {
  const reports = await readReports(env);
  const visible = group ? reports.filter((report) => report.group === group) : reports;

  return json({
    reports: visible.sort(
      (a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt)
    )
  });
}

async function uploadReport(request, env, session) {
  if (session.role !== 'group') {
    return json({ error: 'Faqat guruhlar rasm yuklashi mumkin.' }, 403);
  }

  if (!env.IMGBB_KEY) {
    return json({ error: 'ImgBB kaliti sozlanmagan.' }, 500);
  }

  const formData = await request.formData();
  const file = formData.get('image');

  if (!(file instanceof File)) {
    return json({ error: 'Rasm fayli tanlanmagan.' }, 400);
  }

  if (!file.type.startsWith('image/')) {
    return json({ error: 'Faqat rasm fayllarini yuklash mumkin.' }, 400);
  }

  if (file.size > MAX_IMAGE_BYTES) {
    return json({ error: 'Rasm hajmi 10 MB dan oshmasligi kerak.' }, 400);
  }

  const reports = await readReports(env);

  const duplicate = reports.some(
    (report) =>
      report.group === session.group &&
      report.fileName === file.name &&
      report.fileSize === file.size
  );

  if (duplicate) {
    return json({ error: 'Bu fayl avval yuklangan.' }, 409);
  }

  const imageBase64 = bytesToBase64(
    new Uint8Array(await file.arrayBuffer())
  );

  const uploadBody = new FormData();
  uploadBody.append('image', imageBase64);
  uploadBody.append(
    'name',
    file.name.replace(/\.[^/.]+$/, '').slice(0, 80)
  );

  const uploadResponse = await fetch(
    'https://api.imgbb.com/1/upload?key=' +
      encodeURIComponent(env.IMGBB_KEY),
    {
      method: 'POST',
      body: uploadBody
    }
  );

  const uploadResult = await uploadResponse.json().catch(() => null);
  const imageUrl =
    uploadResult?.data?.display_url || uploadResult?.data?.url;

  if (!uploadResponse.ok || !imageUrl) {
    return json({ error: 'Rasmni saqlashda xatolik yuz berdi.' }, 502);
  }

  const report = {
    id: crypto.randomUUID(),
    group: session.group,
    fileName: file.name,
    fileSize: file.size,
    imageUrl,
    uploadedAt: new Date().toISOString(),
    score: null
  };

  reports.push(report);
  await writeReports(env, reports);

  return json({ report }, 201);
}

async function scoreReport(request, env, session, reportId) {
  if (session.role !== 'admin') {
    return json({ error: 'Bu amal faqat admin uchun.' }, 403);
  }

  const body = await request.json().catch(() => null);
  const score = Number(body?.score);

  if (!Number.isInteger(score) || score < 1 || score > 10) {
    return json({ error: 'Ball 1 dan 10 gacha bo‘lishi kerak.' }, 400);
  }

  const reports = await readReports(env);
  const report = reports.find((item) => item.id === reportId);

  if (!report) {
    return json({ error: 'Rasm topilmadi.' }, 404);
  }

  report.score = score;
  report.scoredAt = new Date().toISOString();

  await writeReports(env, reports);

  return json({ report });
}

async function deleteReport(env, session, reportId) {
  if (session.role !== 'admin') {
    return json({ error: 'Bu amal faqat admin uchun.' }, 403);
  }

  const reports = await readReports(env);
  const nextReports = reports.filter((report) => report.id !== reportId);

  if (nextReports.length === reports.length) {
    return json({ error: 'Rasm topilmadi.' }, 404);
  }

  await writeReports(env, nextReports);

  return json({ success: true });
}

async function readReports(env) {
  return (await env.DATA_KV.get('reports', 'json')) || [];
}

async function writeReports(env, reports) {
  await env.DATA_KV.put('reports', JSON.stringify(reports));
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;

  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(
      ...bytes.subarray(index, index + chunkSize)
    );
  }

  return btoa(binary);
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

const APP_HTML = `<!DOCTYPE html>
<html lang="uz">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tozalik hisobot tizimi</title>
<style>
  :root{--navy:#1E3A8A;--blue:#2563EB;--sky:#DBEAFE;--white:#FFFFFF;--text:#1E293B;--muted:#64748B;--ok:#16A34A;--bad:#DC2626}
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:var(--text);min-height:100vh;background:#EFF6FF}
  .hidden{display:none!important}
  #login-view{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px;background:radial-gradient(circle at 15% 10%,rgba(219,234,254,.35) 0,transparent 40%),linear-gradient(135deg,var(--navy) 0%,var(--blue) 60%,#60A5FA 100%);background-attachment:fixed}
  .login-card{width:100%;max-width:420px;background:var(--white);border-radius:20px;padding:40px 32px 28px;text-align:center;box-shadow:0 24px 60px rgba(15,23,42,.35),0 4px 12px rgba(15,23,42,.15)}
  .logo{width:96px;height:96px;margin:-88px auto 20px;border-radius:50%;background:var(--sky);border:5px solid var(--white);box-shadow:0 8px 20px rgba(30,58,138,.3);display:flex;align-items:center;justify-content:center;color:var(--navy);font-weight:700;font-size:13px;overflow:hidden}
  .login-card h1{font-size:22px;line-height:1.3;color:var(--navy)}
  .subtitle{margin-top:6px;font-size:15px;color:var(--blue);font-weight:500}
  .login-card form{margin-top:28px;display:flex;flex-direction:column;gap:14px}
  input[type=text],input[type=password],select{width:100%;padding:14px 16px;font-size:16px;font-family:inherit;color:var(--text);background:#F8FAFF;border:1.5px solid var(--sky);border-radius:12px;outline:none;transition:border-color .2s,box-shadow .2s}
  input:focus,select:focus{background:var(--white);border-color:var(--blue);box-shadow:0 0 0 4px rgba(37,99,235,.18)}
  ::placeholder{color:#94A3B8}
  .btn{padding:13px 20px;font-size:16px;font-weight:600;font-family:inherit;color:var(--white);background:linear-gradient(135deg,var(--blue),var(--navy));border:none;border-radius:12px;cursor:pointer;box-shadow:0 8px 18px rgba(37,99,235,.3);transition:transform .15s,filter .15s}
  .btn:hover{filter:brightness(1.08)}
  .btn:active{transform:translateY(1px)}
  .btn:focus-visible,.nav-btn:focus-visible{outline:3px solid var(--sky);outline-offset:2px}
  .btn.small{padding:8px 14px;font-size:14px;box-shadow:none}
  .btn.danger{background:var(--bad)}
  .error{min-height:20px;font-size:14px;color:var(--bad)}
  .footer{margin-top:24px;padding-top:16px;border-top:1px solid var(--sky);font-size:12px;letter-spacing:.5px;color:var(--muted);font-weight:600}
  #app-view{display:flex;min-height:100vh}
  .sidebar{width:250px;flex-shrink:0;background:linear-gradient(180deg,var(--navy),var(--blue));color:var(--white);display:flex;flex-direction:column;padding:24px 16px;position:sticky;top:0;height:100vh}
  .side-brand{display:flex;align-items:center;gap:12px;padding:0 6px 22px;border-bottom:1px solid rgba(255,255,255,.2);margin-bottom:18px}
  .side-logo{width:46px;height:46px;border-radius:50%;background-color:var(--sky);color:var(--navy);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;flex-shrink:0;overflow:hidden}
  .side-title{font-size:14px;line-height:1.3;font-weight:600}
  .side-user{font-size:12px;opacity:.8;font-weight:400;margin-top:2px}
  .nav{display:flex;flex-direction:column;gap:6px}
  .nav-btn{text-align:left;padding:13px 16px;font-size:15px;font-family:inherit;font-weight:500;color:var(--white);background:transparent;border:none;border-radius:10px;cursor:pointer;transition:background .2s}
  .nav-btn:hover{background:rgba(255,255,255,.14)}
  .nav-btn.active{background:var(--white);color:var(--navy);font-weight:600}
  .nav-btn.exit{margin-top:auto;background:rgba(255,255,255,.12)}
  .side-foot{margin-top:auto;font-size:11px;opacity:.7;padding:14px 6px 0;letter-spacing:.4px}
  .content{flex:1;min-width:0;padding:32px}
  .page-title{font-size:24px;color:var(--navy);margin-bottom:6px}
  .page-sub{color:var(--muted);margin-bottom:24px;font-size:15px}
  .panel{background:var(--white);border-radius:16px;padding:24px;box-shadow:0 6px 22px rgba(30,58,138,.1);margin-bottom:22px}
  .panel h2{font-size:18px;color:var(--navy);margin-bottom:14px}
  .upload-box{border:2px dashed #93C5FD;background:#F8FAFF;border-radius:14px;padding:28px;text-align:center}
  .upload-box input[type=file]{display:block;margin:0 auto 16px;max-width:100%;font-size:14px}
  .msg{margin-top:14px;font-size:14px;min-height:20px}
  .msg.ok{color:var(--ok)}.msg.err{color:var(--bad)}
  .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:14px}
  .group-card{background:var(--white);border-radius:14px;padding:18px 14px;text-align:center;box-shadow:0 6px 18px rgba(30,58,138,.1);border-top:4px solid var(--sky)}
  .group-card .g-name{font-weight:600;color:var(--navy);font-size:15px}
  .group-card .g-score{font-size:34px;font-weight:700;color:var(--blue);margin:8px 0 2px}
  .group-card .g-label{font-size:12px;color:var(--muted)}
  .group-card.high{border-top-color:var(--ok)}.group-card.high .g-score{color:var(--ok)}
  .group-card.low{border-top-color:var(--bad)}.group-card.low .g-score{color:var(--bad)}
  .group-card.empty .g-score{color:#CBD5E1}
  .img-list{display:flex;flex-direction:column;gap:14px}
  .img-item{display:flex;align-items:center;gap:16px;padding:14px;border:1.5px solid var(--sky);border-radius:14px;background:#F8FAFF;flex-wrap:wrap}
  .img-item img{width:96px;height:72px;object-fit:cover;border-radius:10px;background:var(--sky)}
  .img-info{flex:1;min-width:140px}
  .img-info b{color:var(--navy)}
  .img-info span{display:block;font-size:13px;color:var(--muted);margin-top:2px}
  .img-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  .img-actions select{width:84px;padding:9px 10px;font-size:15px}
  .empty-note{color:var(--muted);text-align:center;padding:20px}
  @media(max-width:760px){
    #app-view{flex-direction:column}
    .sidebar{position:fixed;bottom:0;left:0;right:0;top:auto;width:100%;height:auto;flex-direction:row;padding:8px;z-index:10;box-shadow:0 -6px 20px rgba(15,23,42,.2)}
    .side-brand,.side-foot{display:none}
    .nav{flex-direction:row;width:100%;gap:4px}
    .nav-btn,.nav-btn.exit{flex:1;text-align:center;padding:11px 4px;font-size:12px;margin:0}
    .content{padding:20px 16px 96px}
    .page-title{font-size:21px}
    .login-card{padding:36px 22px 24px}
  }
  @media(prefers-reduced-motion:reduce){*{transition:none!important}}
</style>
</head>
<body>
<div id="login-view">
  <div class="login-card">
    <div class="logo" role="img" aria-label="Andijon shahar 6-son texnikumi logotipi">6-SON</div>
    <h1>Andijon shahar 6-son texnikumi</h1>
    <p class="subtitle">Tozalik hisobot tizimi</p>
    <form onsubmit="return false">
      <input type="text" id="login-input" placeholder="Guruh raqami yoki admin" autocomplete="username">
      <input type="password" id="password-input" placeholder="Parol" autocomplete="current-password">
      <div class="error" id="login-error"></div>
      <button type="submit" class="btn" id="login-btn" onclick="login()">Kirish</button>
    </form>
    <div class="footer">ASOSCHI: XASANJONOV A.</div>
  </div>
</div>
<div id="app-view" class="hidden">
  <aside class="sidebar">
    <div class="side-brand">
      <div class="side-logo" role="img" aria-label="Logotip">6</div>
      <div class="side-title">Tozalik hisobot tizimi<div class="side-user" id="user-label"></div></div>
    </div>
    <nav class="nav">
      <button class="nav-btn active" data-page="home" onclick="showPage('home')">Bosh sahifa</button>
      <button class="nav-btn" data-page="upload" onclick="showPage('upload')">Rasm yuklash</button>
      <button class="nav-btn" data-page="results" onclick="showPage('results')">Natijalar</button>
      <button class="nav-btn exit" onclick="logout()">Chiqish</button>
    </nav>
    <div class="side-foot">ASOSCHI: XASANJONOV A.</div>
  </aside>
  <main class="content">
    <section id="page-home">
      <h1 class="page-title">Bosh sahifa</h1>
      <p class="page-sub" id="home-sub">Andijon shahar 6-son texnikumi tozalik hisobot tizimiga xush kelibsiz.</p>
      <div id="admin-panel" class="panel hidden">
        <h2>Admin panel: yuklangan rasmlar</h2>
        <div class="img-list" id="admin-images"></div>
      </div>
    </section>
    <section id="page-upload" class="hidden">
      <h1 class="page-title">Rasm yuklash</h1>
      <p class="page-sub">Xonaning tozalik rasmini tanlang va yuboring.</p>
      <div class="panel">
        <div class="upload-box">
          <input type="file" id="file-input" accept="image/*">
          <button class="btn" id="upload-btn" onclick="upload()">Yuklash</button>
        </div>
        <div class="msg" id="upload-msg"></div>
      </div>
    </section>
    <section id="page-results" class="hidden">
      <h1 class="page-title">Natijalar</h1>
      <p class="page-sub">22 ta guruhning tozalik ballari (1 dan 10 gacha).</p>
      <div class="grid" id="results-grid"></div>
    </section>
  </main>
</div>
<script>
var state = { token: localStorage.getItem('token') || '', role: localStorage.getItem('role') || '', group: localStorage.getItem('group') || '' };
async function api(path, opts) {
  opts = opts || {};
  opts.headers = opts.headers || {};
  if (state.token) opts.headers['Authorization'] = 'Bearer ' + state.token;
  var res = await fetch(path, opts);
  var data = await res.json().catch(function () { return {}; });
  if (res.status === 401 && state.token) { logout(); throw new Error('Sessiya tugadi. Qayta kiring.'); }
  if (!res.ok) throw new Error(data.error || data.message || 'Xatolik yuz berdi');
  return data;
}
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function toList(d) { if (Array.isArray(d)) return d; return d.reports || d.items || d.data || []; }
function pickGroup(r) { return r.group != null ? r.group : (r.group_id != null ? r.group_id : (r.groupId != null ? r.groupId : r.guruh)); }
function pickUrl(r) { return r.url || r.image || r.image_url || r.imageUrl || ''; }
function toSummary(d) {
  var src = d.summary || d.scores || d.data || d;
  var out = {};
  if (Array.isArray(src)) {
    src.forEach(function (x) {
      var g = pickGroup(x);
      var s = x.score != null ? x.score : (x.avg != null ? x.avg : x.average);
      if (g != null) out[g] = s;
    });
  } else {
    Object.keys(src).forEach(function (k) {
      var v = src[k];
      out[k] = (v && typeof v === 'object') ? (v.score != null ? v.score : (v.avg != null ? v.avg : v.average)) : v;
    });
  }
  return out;
}
async function login() {
  var err = document.getElementById('login-error');
  err.textContent = '';
  try {
    var d = await api('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: document.getElementById('login-input').value.trim(), password: document.getElementById('password-input').value }) });
    state.token = d.token; state.role = d.role || (d.admin ? 'admin' : 'group'); state.group = d.group != null ? d.group : (d.group_id != null ? d.group_id : '');
    localStorage.setItem('token', state.token);
    localStorage.setItem('role', state.role);
    localStorage.setItem('group', state.group);
    enterApp();
  } catch (e) { err.textContent = e.message; }
}
function logout() {
  localStorage.clear();
  state = { token: '', role: '', group: '' };
  document.getElementById('app-view').classList.add('hidden');
  document.getElementById('login-view').classList.remove('hidden');
  document.getElementById('password-input').value = '';
}
function enterApp() {
  document.getElementById('login-view').classList.add('hidden');
  document.getElementById('app-view').classList.remove('hidden');
  document.getElementById('user-label').textContent = state.role === 'admin' ? 'Administrator' : (state.group + '-guruh');
  showPage('home');
}
function showPage(name) {
  ['home', 'upload', 'results'].forEach(function (p) { document.getElementById('page-' + p).classList.toggle('hidden', p !== name); });
  document.querySelectorAll('.nav-btn[data-page]').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-page') === name); });
  var showAdmin = (name === 'home' && state.role === 'admin');
  document.getElementById('admin-panel').classList.toggle('hidden', !showAdmin);
  if (showAdmin) loadAdmin();
  if (name === 'results') loadResults();
}
async function upload() {
  var msg = document.getElementById('upload-msg');
  var f = document.getElementById('file-input').files[0];
  msg.className = 'msg';
  if (!f) { msg.className = 'msg err'; msg.textContent = 'Avval rasm tanlang.'; return; }
  var fd = new FormData();
  fd.append('image', f);
  if (state.group) fd.append('group', state.group);
  try {
    await api('/api/reports', { method: 'POST', body: fd });
    msg.className = 'msg ok'; msg.textContent = 'Rasm muvaffaqiyatli yuklandi.';
    document.getElementById('file-input').value = '';
  } catch (e) { msg.className = 'msg err'; msg.textContent = e.message; }
}
async function loadResults() {
  var scores = {};
  try { scores = toSummary(await api('/api/summary')); } catch (e) {}
  var html = '';
  for (var i = 1; i <= 22; i++) {
    var s = scores[i];
    var has = s !== undefined && s !== null && s !== '';
    var cls = !has ? 'empty' : (s >= 8 ? 'high' : (s <= 4 ? 'low' : ''));
    html += '<div class="group-card ' + cls + '"><div class="g-name">' + i + '-guruh</div><div class="g-score">' + (has ? esc(s) : '–') + '</div><div class="g-label">' + (has ? 'ball' : 'baholanmagan') + '</div></div>';
  }
  document.getElementById('results-grid').innerHTML = html;
}
async function loadAdmin() {
  var box = document.getElementById('admin-images');
  try {
    var list = toList(await api('/api/reports'));
    if (!list.length) { box.innerHTML = '<div class="empty-note">Hozircha rasm yuklanmagan.</div>'; return; }
    box.innerHTML = list.map(function (it) {
      var id = esc(it.id);
      var opts = '';
      for (var n = 1; n <= 10; n++) opts += '<option value="' + n + '"' + (it.score == n ? ' selected' : '') + '>' + n + '</option>';
      return '<div class="img-item"><img src="' + esc(pickUrl(it)) + '" alt="Rasm"><div class="img-info"><b>' + esc(pickGroup(it)) + '-guruh</b><span>' + (it.score ? 'Ball: ' + esc(it.score) : 'Baholanmagan') + '</span></div><div class="img-actions"><select id="sc-' + id + '">' + opts + '</select><button class="btn small" onclick="score(\'' + id + '\')">Ball qo\'yish</button><button class="btn small danger" onclick="removeImage(\'' + id + '\')">O\'chirish</button></div></div>';
    }).join('');
  } catch (e) { box.innerHTML = '<div class="empty-note">' + esc(e.message) + '</div>'; }
}
async function score(id) {
  var v = document.getElementById('sc-' + id).value;
  try {
    await api('/api/reports/' + encodeURIComponent(id) + '/score', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ score: Number(v) }) });
    loadAdmin();
  } catch (e) { alert(e.message); }
}
async function removeImage(id) {
  if (!confirm("Rasm o'chirilsinmi?")) return;
  try {
    await api('/api/reports/' + encodeURIComponent(id), { method: 'DELETE' });
    loadAdmin();
  } catch (e) { alert(e.message); }
}
document.getElementById('password-input').addEventListener('keydown', function (e) { if (e.key === 'Enter') login(); });
if (state.token) enterApp();
</script>
<style>
body{background:#e8f9ee!important;color:#14532d!important;font-family:sans-serif!important;}
h1,h2,h3{color:#15803d!important;}
button,.btn,input[type="submit"]{background:#16a34a!important;color:#fff!important;border:none!important;border-radius:10px!important;padding:12px 20px!important;font-weight:bold!important;cursor:pointer!important;box-shadow:0 3px 10px rgba(22,163,74,.3)!important;}
button:hover,.btn:hover{background:#15803d!important;}
input,select,textarea{border:2px solid #86efac!important;border-radius:10px!important;padding:10px!important;}
input:focus,select:focus{border-color:#16a34a!important;outline:none!important;}
table{border-collapse:collapse;width:100%!important;}
th{background:#16a34a!important;color:#fff!important;padding:10px!important;}
td{border:1px solid #bbf7d0!important;padding:8px!important;}
.card,.login-box,.container,form{background:#fff!important;border:1px solid #86efac!important;border-radius:14px!important;padding:15px!important;}
</style>
</body>
</html>
`;
