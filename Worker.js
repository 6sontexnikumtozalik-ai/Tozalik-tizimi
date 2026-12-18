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

const APP_HTML = String.raw`<!doctype html>
<html lang="uz">
const APP_HTML = `<!doctype html>
<html lang="uz">
... (butun HTML kodingiz) ...
</html>`;
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="theme-color" content="#1E3A8A">
  <title>Tozalik hisobot tizimi</title>

  <style>
    :root {
      --navy: #1E3A8A;
      --blue: #2563EB;
      --blue-dark: #1D4ED8;
      --blue-soft: #DBEAFE;
      --blue-pale: #EFF6FF;
      --white: #FFFFFF;
      --ink: #172554;
      --muted: #64748B;
      --line: #D7E3F5;
      --success: #15803D;
      --success-soft: #DCFCE7;
      --danger: #B91C1C;
      --danger-soft: #FEE2E2;
      --shadow: 0 20px 60px rgba(30, 58, 138, .12);
      font-family: Inter, ui-sans-serif, system-ui, -apple-system,
        BlinkMacSystemFont, "Segoe UI", sans-serif;
    }

    * {
      box-sizing: border-box;
    }

    body {
      margin: 0;
      color: var(--ink);
      background: linear-gradient(
        135deg,
        #F8FBFF 0%,
        #EEF5FF 100%
      );
      min-height: 100vh;
    }

    button,
    input {
      font: inherit;
    }

    button {
      cursor: pointer;
    }

    .hidden {
      display: none !important;
    }

    .login-page {
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
      position: relative;
      overflow: hidden;
    }

    .login-page::before,
    .login-page::after {
      content: "";
      position: absolute;
      border-radius: 50%;
      pointer-events: none;
    }

    .login-page::before {
      width: 420px;
      height: 420px;
      background: rgba(37, 99, 235, .10);
      top: -180px;
      right: -120px;
    }

    .login-page::after {
      width: 320px;
      height: 320px;
      background: rgba(219, 234, 254, .65);
      bottom: -170px;
      left: -110px;
    }

    .login-card {
      position: relative;
      z-index: 1;
      width: min(100%, 460px);
      background: rgba(255, 255, 255, .96);
      border: 1px solid rgba(215, 227, 245, .9);
      border-radius: 28px;
      padding: 38px;
      box-shadow: var(--shadow);
      animation: rise .5s ease both;
    }

    .brand {
      text-align: center;
    }

    .brand-logo {
      width: 104px;
      height: 104px;
      border-radius: 50%;
      object-fit: cover;
      display: block;
      margin: 0 auto 20px;
      border: 5px solid var(--blue-soft);
      background: var(--blue-pale);
      box-shadow: 0 10px 24px rgba(30, 58, 138, .14);
    }

    .brand-logo[src="[LOGO_URL_BU_YERGA]"] {
      object-fit: contain;
      padding: 22px;
    }

    .brand h1 {
      font-size: clamp(22px, 4vw, 30px);
      line-height: 1.2;
      margin: 0;
      letter-spacing: -.04em;
    }

    .brand p {
      color: var(--blue);
      font-size: 16px;
      font-weight: 700;
      margin: 10px 0 0;
    }

    .login-form {
      margin-top: 30px;
    }

    .field {
      margin-bottom: 18px;
    }

    .field label {
      display: block;
      font-weight: 700;
      font-size: 14px;
      margin-bottom: 8px;
    }

    .field input {
      width: 100%;
      border: 1px solid var(--line);
      background: #FBFDFF;
      color: var(--ink);
      border-radius: 13px;
      padding: 13px 15px;
      outline: 0;
      transition: border .2s, box-shadow .2s;
    }

.field input:focus {
      border-color: var(--blue);
      box-shadow: 0 0 0 4px rgba(37, 99, 235, .12);
    }

    .primary-button {
      border: 0;
      background: var(--blue);
      color: var(--white);
      border-radius: 13px;
      padding: 14px 18px;
      font-weight: 800;
      width: 100%;
      transition: transform .2s, background .2s, box-shadow .2s;
      box-shadow: 0 8px 18px rgba(37, 99, 235, .22);
    }

    .primary-button:hover {
      background: var(--blue-dark);
      transform: translateY(-1px);
    }

    .primary-button:disabled {
      opacity: .65;
      cursor: wait;
      transform: none;
    }

    .login-error,
    .notice {
      border-radius: 12px;
      padding: 12px 14px;
      font-size: 14px;
      margin-top: 16px;
    }

    .login-error {
      color: var(--danger);
      background: var(--danger-soft);
    }

    .notice {
      color: var(--success);
      background: var(--success-soft);
    }

    .founder {
      text-align: center;
      color: var(--muted);
      font-size: 12px;
      letter-spacing: .08em;
      font-weight: 700;
      margin: 28px 0 0;
    }

    .app-shell {
      min-height: 100vh;
      display: grid;
      grid-template-columns: 260px 1fr;
    }

    .sidebar {
      background: var(--navy);
      color: var(--white);
      padding: 28px 18px;
      display: flex;
      flex-direction: column;
      position: sticky;
      top: 0;
      height: 100vh;
    }

    .side-brand {
      padding: 4px 12px 28px;
      border-bottom: 1px solid rgba(255, 255, 255, .16);
    }

    .side-brand strong {
      display: block;
      font-size: 18px;
      line-height: 1.25;
    }

    .side-brand span {
      color: #BFDBFE;
      display: block;
      margin-top: 7px;
      font-size: 13px;
    }

    .nav {
      display: grid;
      gap: 8px;
      margin-top: 24px;
    }

    .nav-button {
      width: 100%;
      text-align: left;
      border: 1px solid transparent;
      color: #DBEAFE;
      background: transparent;
      border-radius: 12px;
      padding: 13px 14px;
      font-weight: 700;
      transition: background .2s, color .2s, transform .2s;
    }

    .nav-button:hover {
      background: rgba(255, 255, 255, .10);
      color: var(--white);
      transform: translateX(2px);
    }

    .nav-button.active {
      background: var(--white);
      color: var(--navy);
      box-shadow: 0 8px 18px rgba(0, 0, 0, .12);
    }

    .side-footer {
      margin-top: auto;
      color: #BFDBFE;
      font-size: 11px;
      line-height: 1.6;
      padding: 18px 12px 0;
    }

    .content {
      min-width: 0;
      padding: 26px clamp(18px, 4vw, 48px);
    }

    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding-bottom: 28px;
    }

    .topbar h1 {
      margin: 0;
      font-size: clamp(22px, 4vw, 34px);
      letter-spacing: -.045em;
      line-height: 1.2;
    }

    .topbar p {
      color: var(--muted);
      margin: 7px 0 0;
    }

    .role-pill {
      background: var(--blue-soft);
      color: var(--navy);
      border-radius: 99px;
      padding: 9px 13px;
      font-size: 12px;
      font-weight: 800;
      white-space: nowrap;
    }

    .page-title {
      margin: 0;
      font-size: 24px;
      letter-spacing: -.03em;
    }

    .page-subtitle {
      color: var(--muted);
      margin: 8px 0 24px;
    }

    .stats {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 16px;
      margin-bottom: 24px;
    }

    .stat-card,
    .panel {
      background: rgba(255, 255, 255, .94);
      border: 1px solid var(--line);
      border-radius: 20px;
      box-shadow: 0 12px 32px rgba(30, 58, 138, .07);
    }

    .stat-card {
      padding: 20px;
    }

    .stat-card span {
      display: block;
      color: var(--muted);
      font-size: 13px;
      font-weight: 700;
    }

    .stat-card strong {
      display: block;
      color: var(--navy);
      font-size: 30px;
      margin-top: 8px;
    }

.panel {
      padding: clamp(18px, 3vw, 28px);
    }

    .section-heading {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 18px;
    }

    .section-heading h2 {
      font-size: 18px;
      margin: 0;
    }

    .section-heading span {
      color: var(--muted);
      font-size: 13px;
    }

    .group-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
      gap: 12px;
    }

    .group-card {
      border: 1px solid var(--line);
      background: #FBFDFF;
      border-radius: 15px;
      padding: 16px;
      text-align: left;
      transition: border .2s, transform .2s, box-shadow .2s;
    }

    .group-card:hover {
      border-color: #93C5FD;
      transform: translateY(-2px);
      box-shadow: 0 10px 22px rgba(37, 99, 235, .11);
    }

    .group-card strong {
      display: block;
      color: var(--navy);
      font-size: 16px;
    }

    .group-card span {
      color: var(--muted);
      font-size: 13px;
      display: block;
      margin-top: 8px;
    }

    .upload-box {
      border: 2px dashed #93C5FD;
      background: var(--blue-pale);
      border-radius: 18px;
      padding: 26px;
      text-align: center;
    }

    .upload-box h3 {
      margin: 0 0 8px;
      font-size: 18px;
    }

    .upload-box p {
      color: var(--muted);
      margin: 0 0 20px;
      font-size: 14px;
    }

    .file-input {
      width: 100%;
      max-width: 420px;
      border: 1px solid var(--line);
      background: var(--white);
      border-radius: 12px;
      padding: 10px;
      color: var(--muted);
    }

    .upload-box .primary-button {
      max-width: 420px;
      margin-top: 14px;
    }

    .reports-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
      gap: 18px;
    }

    .report-card {
      overflow: hidden;
      background: var(--white);
      border: 1px solid var(--line);
      border-radius: 18px;
      box-shadow: 0 10px 26px rgba(30, 58, 138, .08);
    }

    .report-image {
      width: 100%;
      height: 190px;
      display: block;
      object-fit: cover;
      background: var(--blue-pale);
    }

    .report-body {
      padding: 15px;
    }

    .report-meta {
      color: var(--muted);
      font-size: 12px;
      line-height: 1.6;
    }

    .score-line {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-top: 13px;
    }

    .score-badge {
      color: var(--navy);
      background: var(--blue-soft);
      border-radius: 9px;
      padding: 7px 9px;
      font-size: 13px;
      font-weight: 800;
    }

    .score-form {
      display: flex;
      gap: 7px;
      margin-top: 12px;
    }

    .score-form input {
      width: 66px;
      border: 1px solid var(--line);
      border-radius: 9px;
      padding: 8px;
    }

    .small-button {
      border: 0;
      border-radius: 9px;
      padding: 8px 11px;
      background: var(--blue);
      color: var(--white);
      font-size: 12px;
      font-weight: 800;
    }

    .danger-button {
      border: 0;
      border-radius: 9px;
      padding: 8px 11px;
      background: var(--danger-soft);
      color: var(--danger);
      font-size: 12px;
      font-weight: 800;
    }

    .back-button {
      border: 0;
      background: var(--blue-soft);
      color: var(--navy);
      border-radius: 10px;
      padding: 10px 13px;
      font-weight: 800;
      margin-bottom: 18px;
    }

    .empty {
      border: 1px dashed #A5B4FC;
      border-radius: 16px;
      padding: 28px 18px;
      text-align: center;
      color: var(--muted);
      background: #FAFCFF;
    }

    .loading {
      color: var(--muted);
      padding: 18px 0;
    }

.toast {
      position: fixed;
      right: 22px;
      bottom: 22px;
      z-index: 10;
      max-width: min(360px, calc(100vw - 44px));
      padding: 14px 16px;
      border-radius: 13px;
      color: var(--white);
      background: var(--navy);
      box-shadow: var(--shadow);
      animation: rise .25s ease both;
    }

    .toast.error {
      background: var(--danger);
    }

    @keyframes rise {
      from {
        opacity: 0;
        transform: translateY(12px);
      }

      to {
        opacity: 1;
        transform: translateY(0);
      }
    }

    @media (max-width: 780px) {
      .app-shell {
        display: block;
      }

      .sidebar {
        height: auto;
        position: relative;
        padding: 18px 14px 14px;
      }

      .side-brand {
        padding: 4px 8px 16px;
      }

      .nav {
        grid-template-columns: repeat(4, minmax(0, 1fr));
        margin-top: 14px;
        gap: 6px;
      }

      .nav-button {
        text-align: center;
        padding: 10px 5px;
        font-size: 11px;
      }

      .side-footer {
        display: none;
      }

      .content {
        padding: 22px 16px 32px;
      }

      .topbar {
        padding-bottom: 22px;
        align-items: flex-start;
      }

      .role-pill {
        padding: 7px 9px;
      }

      .stats {
        grid-template-columns: 1fr;
        gap: 10px;
      }

      .stat-card {
        padding: 15px 17px;
      }

      .stat-card strong {
        font-size: 25px;
      }
    }

    @media (max-width: 420px) {
      .login-card {
        padding: 28px 20px;
        border-radius: 22px;
      }

      .group-grid {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }

      .group-card {
        padding: 13px;
      }

      .reports-grid {
        grid-template-columns: 1fr;
      }
    }
  </style>
</head>

<body>
  <div id="loginPage" class="login-page">
    <section class="login-card">
      <div class="brand">
        <img
          class="brand-logo"
          src="${LOGO_URL}"
          alt="Texnikum logotipi"
        >

        <h1>Andijon shahar 6-son texnikumi</h1>
        <p>Tozalik hisobot tizimi</p>
      </div>

      <form id="loginForm" class="login-form">
        <div class="field">
          <label for="login">Guruh raqami yoki admin</label>
          <input
            id="login"
            name="login"
            autocomplete="username"
            placeholder="Masalan: 6 yoki admin"
            required
          >
        </div>

        <div class="field">
          <label for="password">Parol</label>
          <input
            id="password"
            name="password"
            type="password"
            autocomplete="current-password"
            placeholder="Parolingizni kiriting"
            required
          >
        </div>

        <button class="primary-button" type="submit">Kirish</button>
        <div id="loginError" class="login-error hidden"></div>
      </form>

      <p class="founder">ASOSCHI: XASANJONOV A.</p>
    </section>
  </div>

  <div id="appShell" class="app-shell hidden">
    <aside class="sidebar">
      <div class="side-brand">
        <strong>
          Andijon shahar<br>
          6-son texnikumi
        </strong>
        <span>Tozalik hisobot tizimi</span>
      </div>

      <nav class="nav" aria-label="Asosiy menyu">
        <button class="nav-button active" data-view="home">
          Bosh sahifa
        </button>

        <button class="nav-button" data-view="upload">
          Rasm yuklash
        </button>

        <button class="nav-button" data-view="results">
          Natijalar
        </button>

        <button class="nav-button" data-view="logout">
          Chiqish
        </button>
      </nav>

      <div class="side-footer">
        ASOSCHI: XASANJONOV A.
      </div>
    </aside>

    <main class="content">
      <header class="topbar">
        <div>
          <h1>Andijon shahar 6-son texnikumi</h1>
          <p id="welcomeText">Tozalik holatini kuzatish paneli</p>
        </div>

<div id="rolePill" class="role-pill">Guruh</div>
      </header>

      <div id="viewRoot"></div>
    </main>
  </div>

  <div id="toast" class="toast hidden"></div>

  <script>
    (function () {
      var session = null;
      var currentView = 'home';
      var toastTimer = null;

      var logo = document.querySelector('.brand-logo');

      if (logo) {
        logo.addEventListener('error', function () {
          logo.style.display = 'none';
        });
      }

      function getStoredSession() {
        try {
          return JSON.parse(
            localStorage.getItem('tozalik_session') || 'null'
          );
        } catch (error) {
          return null;
        }
      }

      function api(path, options) {
        var requestOptions = options || {};

        requestOptions.headers = Object.assign(
          {},
          requestOptions.headers || {},
          session
            ? { Authorization: 'Bearer ' + session.token }
            : {}
        );

        return fetch(path, requestOptions).then(function (response) {
          return response.json().catch(function () {
            return {};
          }).then(function (body) {
            if (!response.ok) {
              throw new Error(
                body.error || 'So‘rov bajarilmadi.'
              );
            }

            return body;
          });
        });
      }

      function showToast(message, isError) {
        var toast = document.getElementById('toast');

        toast.textContent = message;
        toast.className = 'toast' + (isError ? ' error' : '');

        clearTimeout(toastTimer);

        toastTimer = setTimeout(function () {
          toast.className = 'toast hidden';
        }, 3500);
      }

      function escapeHtml(value) {
        return String(value == null ? '' : value).replace(
          /[&<>'"]/g,
          function (character) {
            return {
              '&': '&amp;',
              '<': '&lt;',
              '>': '&gt;',
              "'": '&#39;',
              '"': '&quot;'
            }[character];
          }
        );
      }

      function formatDate(value) {
        return new Intl.DateTimeFormat('uz-UZ', {
          dateStyle: 'medium',
          timeStyle: 'short'
        }).format(new Date(value));
      }

      function setView(view) {
        if (view === 'logout') {
          localStorage.removeItem('tozalik_session');
          session = null;

          document
            .getElementById('appShell')
            .classList.add('hidden');

          document
            .getElementById('loginPage')
            .classList.remove('hidden');

          return;
        }

        currentView = view;

        document
          .querySelectorAll('.nav-button')
          .forEach(function (button) {
            button.classList.toggle(
              'active',
              button.dataset.view === view
            );
          });

        if (view === 'home') renderHome();
        if (view === 'upload') renderUpload();
        if (view === 'results') renderResults();
      }

      function showApp() {
        document
          .getElementById('loginPage')
          .classList.add('hidden');

        document
          .getElementById('appShell')
          .classList.remove('hidden');

        document.getElementById('rolePill').textContent =
          session.role === 'admin'
            ? 'Administrator'
            : session.group + '-guruh';

        document.getElementById('welcomeText').textContent =
          session.role === 'admin'
            ? 'Barcha guruhlar nazorati'
            : session.group + '-guruh uchun shaxsiy panel';

        setView(currentView);
      }

      function renderHome() {
        var root = document.getElementById('viewRoot');

        root.innerHTML =

'<h2 class="page-title">Bosh sahifa</h2>' +
          '<p class="page-subtitle">' +
          'Tozalik hisobotlarini bir joyda ko‘ring va boshqaring.' +
          '</p>' +
          '<div id="homeContent" class="loading">' +
          'Ma’lumotlar yuklanmoqda...' +
          '</div>';

        api('/api/summary').then(function (data) {
          var groups = data.groups || [];

          var totalPhotos = groups.reduce(function (
            sum,
            item
          ) {
            return sum + item.photoCount;
          }, 0);

          var scored = groups.filter(function (item) {
            return item.score !== null;
          }).length;

          var myGroup =
            session.role === 'group'
              ? groups.find(function (item) {
                  return item.group === session.group;
                })
              : null;

          var cards =
            session.role === 'admin'
              ? [
                  ['Jami guruhlar', '22'],
                  ['Yuklangan rasmlar', String(totalPhotos)],
                  ['Baholangan guruhlar', String(scored)]
                ]
              : [
                  ['Guruhingiz', session.group + '-guruh'],
                  [
                    'Rasmlar soni',
                    String(myGroup ? myGroup.photoCount : 0)
                  ],
                  [
                    'Oxirgi ball',
                    myGroup && myGroup.score !== null
                      ? myGroup.score + '/10'
                      : 'Ball yo‘q'
                  ]
                ];

          document.getElementById('homeContent').innerHTML =
            '<div class="stats">' +
            cards
              .map(function (card) {
                return (
                  '<div class="stat-card">' +
                  '<span>' +
                  escapeHtml(card[0]) +
                  '</span>' +
                  '<strong>' +
                  escapeHtml(card[1]) +
                  '</strong>' +
                  '</div>'
                );
              })
              .join('') +
            '</div>' +
            '<section class="panel">' +
            '<div class="section-heading">' +
            '<h2>Guruhlar holati</h2>' +
            '<span>Guruhni tanlab natijalarni ko‘ring</span>' +
            '</div>' +
            '<div class="group-grid">' +
            groups.map(groupCard).join('') +
            '</div>' +
            '</section>';

          bindGroupCards();
        }).catch(function (error) {
          document.getElementById('homeContent').innerHTML =
            '<div class="empty">' +
            escapeHtml(error.message) +
            '</div>';
        });
      }

      function groupCard(item) {
        var score =
          item.score === null
            ? 'Ball qo‘yilmagan'
            : item.score + '/10';

        return (
          '<button class="group-card" data-group="' +
          escapeHtml(item.group) +
          '">' +
          '<strong>' +
          escapeHtml(item.label) +
          '</strong>' +
          '<span>' +
          escapeHtml(score) +
          ' · ' +
          item.photoCount +
          ' ta rasm' +
          '</span>' +
          '</button>'
        );
      }

      function bindGroupCards() {
        document
          .querySelectorAll('.group-card')
          .forEach(function (card) {
            card.addEventListener('click', function () {
              renderGroupDetail(card.dataset.group);
            });
          });
      }

      function renderUpload() {
        var root = document.getElementById('viewRoot');

        if (session.role === 'admin') {
          root.innerHTML =
            '<h2 class="page-title">Rasm yuklash</h2>' +
            '<p class="page-subtitle">' +
            'Bu bo‘lim faqat guruhlar uchun ochiq.' +
            '</p>' +
            '<div class="empty">' +
            'Administrator sifatida siz barcha guruhlar rasmlarini ' +
            'Natijalar bo‘limidan ko‘rishingiz va baholashingiz mumkin.' +
            '</div>';

          return;
        }

root.innerHTML =
          '<h2 class="page-title">Rasm yuklash</h2>' +
          '<p class="page-subtitle">' +
          escapeHtml(session.group) +
          '-guruh uchun bugungi tozalik hisobotini yuboring.' +
          '</p>' +
          '<section class="panel">' +
          '<div class="upload-box">' +
          '<h3>Rasmni tanlang</h3>' +
          '<p>' +
          'Sana avtomatik qo‘shiladi. Bir xil nom va hajmdagi ' +
          'faylni qayta yuklab bo‘lmaydi.' +
          '</p>' +
          '<form id="uploadForm">' +
          '<input class="file-input" id="imageFile" ' +
          'type="file" accept="image/*" required>' +
          '<button class="primary-button" type="submit">' +
          'Rasmni yuklash' +
          '</button>' +
          '</form>' +
          '<div id="uploadMessage"></div>' +
          '</div>' +
          '</section>';

        document
          .getElementById('uploadForm')
          .addEventListener('submit', function (event) {
            event.preventDefault();

            var fileInput = document.getElementById('imageFile');
            var file = fileInput.files[0];

            if (!file) return;

            var button = event.currentTarget.querySelector(
              'button'
            );

            button.disabled = true;

            var body = new FormData();
            body.append('image', file);

            api('/api/reports', {
              method: 'POST',
              body: body
            }).then(function () {
              document.getElementById(
                'uploadMessage'
              ).innerHTML =
                '<div class="notice">' +
                'Muvaffaqiyatli yuklandi ✅' +
                '</div>';

              fileInput.value = '';

              showToast('Rasm muvaffaqiyatli yuklandi.');
            }).catch(function (error) {
              document.getElementById(
                'uploadMessage'
              ).innerHTML =
                '<div class="login-error">' +
                escapeHtml(error.message) +
                '</div>';
            }).finally(function () {
              button.disabled = false;
            });
          });
      }

      function renderResults() {
        var root = document.getElementById('viewRoot');

        root.innerHTML =
          '<h2 class="page-title">Natijalar</h2>' +
          '<p class="page-subtitle">' +
          'Har bir guruhning oxirgi bahosi va hisobotlari.' +
          '</p>' +
          '<section class="panel">' +
          '<div id="resultsContent" class="loading">' +
          'Natijalar yuklanmoqda...' +
          '</div>' +
          '</section>';

        api('/api/summary').then(function (data) {
          document.getElementById('resultsContent').innerHTML =
            '<div class="group-grid">' +
            (data.groups || []).map(groupCard).join('') +
            '</div>';

          bindGroupCards();
        }).catch(function (error) {
          document.getElementById(
            'resultsContent'
          ).innerHTML =
            '<div class="empty">' +
            escapeHtml(error.message) +
            '</div>';
        });
      }

      function renderGroupDetail(group) {
        var root = document.getElementById('viewRoot');

        var canView =
          session.role === 'admin' || session.group === group;

        root.innerHTML =
          '<button id="backButton" class="back-button">' +
          '← Orqaga' +
          '</button>' +
          '<h2 class="page-title">' +
          escapeHtml(group) +
          '-guruh' +
          '</h2>' +
          '<p class="page-subtitle">' +
          'Rasmlar, sanalar va ballar.' +
          '</p>' +
          '<section class="panel">' +
          '<div id="detailContent" class="loading">' +
          'Rasmlar yuklanmoqda...' +
          '</div>' +
          '</section>';

        document
          .getElementById('backButton')
          .addEventListener('click', function () {
            setView(currentView);
          });

if (!canView) {
          document.getElementById('detailContent').innerHTML =
            '<div class="empty">' +
            'Boshqa guruhlarning rasmlarini faqat ' +
            'administrator ko‘rishi mumkin.' +
            '</div>';

          return;
        }

        api(
          '/api/reports?group=' + encodeURIComponent(group)
        ).then(function (data) {
          var reports = data.reports || [];

          document.getElementById('detailContent').innerHTML =
            reports.length
              ? '<div class="reports-grid">' +
                reports.map(reportCard).join('') +
                '</div>'
              : '<div class="empty">' +
                'Hozircha yuklangan rasm yo‘q.' +
                '</div>';

          bindReportActions();
        }).catch(function (error) {
          document.getElementById(
            'detailContent'
          ).innerHTML =
            '<div class="empty">' +
            escapeHtml(error.message) +
            '</div>';
        });
      }

      function reportCard(report) {
        var score =
          report.score === null
            ? 'Ball qo‘yilmagan'
            : report.score + '/10';

        var adminControls =
          session.role === 'admin'
            ? '<form class="score-form" data-id="' +
              escapeHtml(report.id) +
              '">' +
              '<input type="number" min="1" max="10" value="' +
              (report.score === null ? '' : report.score) +
              '" placeholder="1-10" required>' +
              '<button class="small-button" type="submit">' +
              'Ball qo‘yish' +
              '</button>' +
              '<button class="danger-button delete-report" ' +
              'type="button" data-id="' +
              escapeHtml(report.id) +
              '">' +
              'O‘chirish' +
              '</button>' +
              '</form>'
            : '';

        return (
          '<article class="report-card">' +
          '<img class="report-image" src="' +
          escapeHtml(report.imageUrl) +
          '" alt="' +
          escapeHtml(report.fileName) +
          '" loading="lazy">' +
          '<div class="report-body">' +
          '<div class="report-meta">' +
          '<strong>' +
          escapeHtml(report.fileName) +
          '</strong><br>' +
          escapeHtml(formatDate(report.uploadedAt)) +
          '</div>' +
          '<div class="score-line">' +
          '<span>Bahosi</span>' +
          '<span class="score-badge">' +
          escapeHtml(score) +
          '</span>' +
          '</div>' +
          adminControls +
          '</div>' +
          '</article>'
        );
      }

      function bindReportActions() {
        document
          .querySelectorAll('.score-form')
          .forEach(function (form) {
            form.addEventListener('submit', function (event) {
              event.preventDefault();

              var score = form.querySelector('input').value;

              api(
                '/api/reports/' +
                  encodeURIComponent(form.dataset.id) +
                  '/score',
                {
                  method: 'PATCH',
                  headers: {
                    'Content-Type': 'application/json'
                  },
                  body: JSON.stringify({ score: score })
                }
              ).then(function () {
                showToast('Ball saqlandi.');
                renderGroupDetail(getDetailGroup());
              }).catch(function (error) {
                showToast(error.message, true);
              });
            });
          });

        document
          .querySelectorAll('.delete-report')
          .forEach(function (button) {
            button.addEventListener('click', function () {
              if (
                !confirm(
                  'Bu rasmni o‘chirishni tasdiqlaysizmi?'
                )
              ) {
                return;
              }

api(
                '/api/reports/' +
                  encodeURIComponent(button.dataset.id),
                {
                  method: 'DELETE'
                }
              ).then(function () {
                showToast('Rasm o‘chirildi.');
                renderGroupDetail(getDetailGroup());
              }).catch(function (error) {
                showToast(error.message, true);
              });
            });
          });
      }

      function getDetailGroup() {
        var title = document.querySelector('.page-title');

        return title
          ? title.textContent.replace('-guruh', '').trim()
          : session.group;
      }

      document
        .getElementById('loginForm')
        .addEventListener('submit', function (event) {
          event.preventDefault();

          var form = event.currentTarget;
          var button = form.querySelector('button');
          var errorBox = document.getElementById('loginError');

          errorBox.classList.add('hidden');
          button.disabled = true;

          api('/api/login', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              login: form.login.value,
              password: form.password.value
            })
          }).then(function (data) {
            session = {
              token: data.token,
              role: data.session.role,
              group: data.session.group || null
            };

            localStorage.setItem(
              'tozalik_session',
              JSON.stringify(session)
            );

            form.reset();
            showApp();
          }).catch(function (error) {
            errorBox.textContent = error.message;
            errorBox.classList.remove('hidden');
          }).finally(function () {
            button.disabled = false;
          });
        });

      document
        .querySelectorAll('.nav-button')
        .forEach(function (button) {
          button.addEventListener('click', function () {
            setView(button.dataset.view);
          });
        });

      session = getStoredSession();

      if (session && session.token) {
        api('/api/me')
          .then(showApp)
          .catch(function () {
            localStorage.removeItem('tozalik_session');
            session = null;
          });
      }
    }());
  </script>
</body>
</html>
;
``
