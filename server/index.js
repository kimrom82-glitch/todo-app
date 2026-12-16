// 백엔드: Express API + 정적 화면 제공.
// 데이터는 Supabase(클라우드 Postgres)에 저장하고, Supabase 접근은 이 서버에서만 합니다.
// 모든 DB 호출은 로그인한 사용자의 토큰으로 하므로 Supabase RLS(행 수준 보안)가 적용됩니다.
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSupabase, checkKey } from './supabase.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// .env 읽기 (이미 설정된 환경 변수는 덮어쓰지 않음)
try {
  process.loadEnvFile(path.join(ROOT, '.env'));
} catch {
  /* .env 가 없으면 아래에서 안내 */
}

const PORT = Number(process.env.PORT) || 3000;
// Render 는 RENDER 와 RENDER_EXTERNAL_URL(공개 주소)을 자동으로 넣어 줍니다.
// - Render 에서는 0.0.0.0(외부 접속 받기), 내 컴퓨터에서는 127.0.0.1(나만 접속). HOST 로 직접 정할 수도 있어요.
// - 앱 주소는 APP_URL → Render 공개 주소 → localhost 순서로 정합니다.
const ON_RENDER = Boolean(process.env.RENDER);
const HOST = process.env.HOST || (ON_RENDER ? '0.0.0.0' : '127.0.0.1');
const APP_URL = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`;
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;

const keyProblem = !SUPABASE_URL ? '.env 에 SUPABASE_URL 을 넣어 주세요.' : checkKey(SUPABASE_KEY);
if (keyProblem) {
  console.error(keyProblem + ' 예시는 .env.example 에 있어요.');
  process.exit(1);
}
const sb = createSupabase({ url: SUPABASE_URL, key: SUPABASE_KEY });

// ---------- 공통 도우미 ----------
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (msg, status = 400) => {
  throw new HttpError(status, msg);
};

// Supabase(PostgREST) 오류를 사용자에게 보여 줄 메시지로 바꿈
function dbError(error) {
  const code = error?.code || '';
  if (code === 'P0002') return new HttpError(404, error.message);
  if (code === 'PGRST116') return new HttpError(404, '찾을 수 없어요.');
  if (code === '42501') return new HttpError(403, '권한이 없어요.');
  if (['23514', '22P02', '22023', '22007', '22008'].includes(code)) return new HttpError(400, '입력값이 올바르지 않아요.');
  if (code === '23505') return new HttpError(400, '이미 있는 값이에요.');
  if (['PGRST205', '42P01', 'PGRST202', '42883'].includes(code))
    return new HttpError(500, 'Supabase 에 표나 함수가 없어요. supabase/schema.sql 을 SQL Editor 에서 실행해 주세요.');
  if (code === 'PGRST301' || code === 'PGRST303') return new HttpError(401, '로그인이 필요해요.');
  console.error('Supabase 오류:', code, error?.message);
  return new HttpError(502, 'Supabase 요청에 실패했어요.');
}
const must = ({ data, error }) => {
  if (error) throw dbError(error);
  return data;
};

function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
function addDays(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function toId(v, name = 'id') {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) fail(`${name} 값이 올바르지 않아요.`);
  return n;
}
function toMin(v, name) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 1440) fail(`${name}은(는) 0~1440 사이의 분이어야 해요.`);
  return n;
}
function text(v, max = 500) {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') fail('문자열이 필요해요.');
  return v.trim().slice(0, max);
}
// 자정을 넘는 실제 기록(예: 23:00~01:00)은 두 날짜로 나눕니다.
function splitRange(date, start, end) {
  if (start === end) fail('시작과 끝 시간이 같아요.');
  if (start === 1440) fail('시작 시간이 올바르지 않아요.');
  if (end > start) return [[date, start, end]];
  const parts = [[date, start, 1440]];
  if (end > 0) parts.push([addDays(date, 1), 0, end]);
  return parts;
}
// 자정을 넘는 계획 블록(예: 수면 23:00~06:30)은 같은 계획표 안에서 두 칸으로 나눕니다.
function blockParts(start, end) {
  if (start === end) fail('시작과 끝 시간이 같아요.');
  if (start === 1440) fail('시작 시간이 올바르지 않아요.');
  if (end > start) return [[start, end]];
  return end > 0 ? [[start, 1440], [0, end]] : [[start, 1440]];
}
// 우선순위: 1 매우 급함, 2 급함, 3 보통, 4 여유
function parsePriority(v) {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 4) fail('우선순위 값이 올바르지 않아요.');
  return n;
}
function parseDue(v) {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (!isDate(v)) fail('마감일은 YYYY-MM-DD 형식이어야 해요.');
  return v;
}
// 한 번에 보낼 수 있는 개수 상한 (본문 100kb 안에서 수천 개를 한꺼번에 만드는 것 막기)
const MAX_TAGS = 20;
const MAX_BLOCKS = 50;
function parseTagNames(v) {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) fail('tags 는 배열이어야 해요.');
  if (v.length > MAX_TAGS) fail(`태그는 ${MAX_TAGS}개까지 붙일 수 있어요.`);
  const seen = new Set();
  const out = [];
  for (const raw of v) {
    const name = text(raw, 30);
    if (name && !seen.has(name.toLowerCase())) {
      seen.add(name.toLowerCase());
      out.push(name);
    }
  }
  return out;
}
function parseRepeat(v) {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || !/^[01]{7}$/.test(v)) fail('반복 요일 값이 올바르지 않아요.');
  return v;
}

// ---------- 로그인 세션 (Supabase Auth 토큰을 httpOnly 쿠키로 보관) ----------
// 토큰은 화면 JavaScript 가 읽을 수 없는 쿠키에만 두고, 백엔드가 꺼내서 Supabase 호출에 씁니다.
const COOKIE_AT = 'todo_at';
const COOKIE_RT = 'todo_rt';
const SECURE = APP_URL.startsWith('https://');
const cookieBase = { httpOnly: true, sameSite: 'lax', secure: SECURE, path: '/' };

function readCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k !== COOKIE_AT && k !== COOKIE_RT) continue;
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      /* 깨진 쿠키는 없는 것으로 봄 → 로그인 필요 */
    }
  }
  return out;
}
function saveSession(res, session) {
  const left = session.expires_at ? session.expires_at * 1000 - Date.now() : (session.expires_in || 3600) * 1000;
  res.cookie(COOKIE_AT, session.access_token, { ...cookieBase, maxAge: Math.max(60_000, left) });
  res.cookie(COOKIE_RT, session.refresh_token, { ...cookieBase, maxAge: 30 * 24 * 3600 * 1000 });
}
function clearSession(res) {
  res.clearCookie(COOKIE_AT, cookieBase);
  res.clearCookie(COOKIE_RT, cookieBase);
}
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.user_metadata?.name || '' });

// 쿠키의 토큰을 확인하고, 곧 만료되면 갱신합니다. 로그인 상태가 아니면 null.
async function currentSession(req, res) {
  let { [COOKIE_AT]: at, [COOKIE_RT]: rt } = readCookies(req);
  let user = null;
  if (at && !sb.expiresSoon(at)) user = await sb.verify(at);
  if (!user && rt) {
    const s = await sb.refresh(rt);
    if (s) {
      saveSession(res, s);
      at = s.access_token;
      user = s.user;
    }
  }
  if (!user) {
    if (at || rt) clearSession(res);
    return null;
  }
  return { user, accessToken: at };
}

// 다른 사이트에서 보낸 요청(CSRF) 막기: 데이터를 바꾸는 요청은 이 앱 주소에서 온 JSON 요청만 허용
// 배포(https)에서는 앱 공개 주소만, 내 컴퓨터에서는 localhost·127.0.0.1 도 허용
const ALLOWED_ORIGINS = new Set(
  SECURE ? [new URL(APP_URL).origin] : [new URL(APP_URL).origin, `http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`]
);
function sameOrigin(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const origin = req.get('origin');
  if (origin && !ALLOWED_ORIGINS.has(origin)) return res.status(403).json({ error: '허용되지 않은 요청이에요.' });
  if (req.method !== 'DELETE' && req.headers['content-length'] !== '0' && !req.is('application/json'))
    return res.status(415).json({ error: 'JSON 요청만 받아요.' });
  next();
}

const AUTH_MESSAGES = {
  invalid_credentials: [401, '이메일 또는 비밀번호가 맞지 않아요.'],
  email_not_confirmed: [403, '이메일 확인이 아직 안 됐어요. 메일함의 확인 링크를 눌러 주세요.'],
  user_already_exists: [400, '이미 가입된 이메일이에요.'],
  email_exists: [400, '이미 가입된 이메일이에요.'],
  weak_password: [400, '비밀번호가 너무 약해요. 더 길고 복잡하게 정해 주세요.'],
  email_address_invalid: [400, '이메일 형식이 올바르지 않아요.'],
  validation_failed: [400, '입력값이 올바르지 않아요.'],
  signup_disabled: [403, '회원가입이 꺼져 있어요. Supabase 의 Authentication 설정을 확인해 주세요.'],
  over_request_rate_limit: [429, '시도가 너무 많아요. 잠시 후 다시 해 주세요.'],
  over_email_send_rate_limit: [429, '확인 메일을 너무 자주 보냈어요. 잠시 후 다시 해 주세요.'],
};
function authFail(error) {
  const known = AUTH_MESSAGES[error?.code];
  if (!known) console.error('Supabase Auth 오류:', error?.code, error?.message);
  const [status, msg] = known || [error?.status === 429 ? 429 : 400, '요청에 실패했어요.'];
  throw new HttpError(status, msg);
}
function readCredentials(body) {
  const email = text(body?.email, 254);
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('이메일을 올바르게 입력해 주세요.');
  if (password.length < 8) fail('비밀번호는 8자 이상이어야 해요.');
  if (password.length > 72) fail('비밀번호가 너무 길어요.');
  return { email, password };
}

const app = express();
app.disable('x-powered-by'); // 어떤 서버 프로그램인지 알리지 않음

// 보안 헤더: 다른 사이트의 iframe 에 넣지 못하게(클릭재킹), 이 앱 주소의 파일만 불러오게(CSP)
const CSP = [
  "default-src 'self'",
  "img-src 'self' data:", // 검색창 돋보기 아이콘(data: SVG)
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': CSP,
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
  });
  if (SECURE) res.set('Strict-Transport-Security', 'max-age=15552000');
  next();
});

app.use(express.json({ limit: '100kb' }));
app.use('/api', sameOrigin);

app.get('/api/health', (req, res) => res.json({ ok: true }));

// ---------- 로그인 (Supabase Auth) ----------
app.post('/api/auth/signup', async (req, res) => {
  const { email, password } = readCredentials(req.body);
  const name = text(req.body?.name, 50);
  if (!name) fail('이름을 입력해 주세요.');
  const { data, error } = await sb.authClient.auth.signUp({ email, password, options: { data: { name } } });
  if (error) authFail(error);
  if (data.session) {
    saveSession(res, data.session);
    return res.json({ user: publicUser(data.session.user) });
  }
  // 이메일 확인이 켜져 있으면 세션 없이 돌아옴. (이미 가입된 이메일이면 identities 가 비어 있음)
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0)
    fail('이미 가입된 이메일이에요.');
  res.json({ needsConfirm: true });
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = readCredentials(req.body);
  const { data, error } = await sb.authClient.auth.signInWithPassword({ email, password });
  if (error) authFail(error);
  saveSession(res, data.session);
  res.json({ user: publicUser(data.user) });
});

app.post('/api/auth/logout', async (req, res) => {
  const { [COOKIE_AT]: at } = readCookies(req);
  // 사용자 자신의 토큰으로 Supabase 세션을 끝냄 (관리자 키 필요 없음)
  if (at) await sb.authClient.auth.admin.signOut(at, 'local').catch(() => {});
  clearSession(res);
  res.status(204).end();
});

app.get('/api/auth/me', async (req, res) => {
  const s = await currentSession(req, res);
  if (!s) return res.status(401).json({ error: '로그인이 필요해요.' });
  res.json({ user: publicUser(s.user) });
});

// 여기부터의 /api 는 로그인해야 쓸 수 있습니다.
// req.db = 로그인한 사용자의 토큰으로 만든 Supabase 클라이언트 → 모든 조회·수정에 RLS 적용
app.use('/api', async (req, res, next) => {
  const s = await currentSession(req, res);
  if (!s) return res.status(401).json({ error: '로그인이 필요해요.' });
  req.user = s.user;
  req.db = sb.forUser(s.accessToken);
  next();
});

// ---------- 할 일 ----------
const TODO_COLUMNS = 'id, title, priority, memo, due_date, is_done, done_at, created_at, updated_at, todo_tags(tags(id, name, color))';
function shapeTodo({ todo_tags, ...t }) {
  const tags = (todo_tags || []).map((x) => x.tags).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  return { ...t, tags };
}
async function loadTodo(db, id) {
  const row = must(await db.from('todos').select(TODO_COLUMNS).eq('id', id).maybeSingle());
  if (!row) fail('할 일을 찾을 수 없어요.', 404);
  return shapeTodo(row);
}

// 목록: ?q=검색어&tag=태그id&today=YYYY-MM-DD&status=all|active|done
app.get('/api/todos', async (req, res) => {
  let query = req.db.from('todos').select(TODO_COLUMNS);
  if (req.query.today) {
    if (!isDate(req.query.today)) fail('today 는 YYYY-MM-DD 형식이어야 해요.');
    query = query.eq('due_date', req.query.today);
  }
  if (req.query.status === 'active') query = query.eq('is_done', false);
  if (req.query.status === 'done') query = query.eq('is_done', true);
  query = query.order('is_done').order('priority').order('due_date', { nullsFirst: false }).order('id', { ascending: false });
  let rows = must(await query).map(shapeTodo);

  const tagId = req.query.tag ? toId(req.query.tag, 'tag') : null;
  if (tagId) rows = rows.filter((t) => t.tags.some((g) => g.id === tagId));
  const q = text(req.query.q, 100).toLowerCase();
  if (q)
    rows = rows.filter(
      (t) => t.title.toLowerCase().includes(q) || t.memo.toLowerCase().includes(q) || t.tags.some((g) => g.name.toLowerCase().includes(q))
    );
  res.json(rows);
});

app.post('/api/todos', async (req, res) => {
  const body = req.body || {};
  const title = text(body.title, 200);
  if (!title) fail('제목을 입력해 주세요.');
  const tags = parseTagNames(body.tags) ?? [];
  // user_id 는 보내지 않아도 Supabase 가 로그인 토큰의 사용자(auth.uid())로 기록합니다.
  const row = must(
    await req.db
      .from('todos')
      .insert({
        title,
        priority: parsePriority(body.priority) ?? 3,
        memo: text(body.memo, 2000),
        due_date: parseDue(body.due_date) ?? null,
      })
      .select('id')
      .single()
  );
  if (tags.length) must(await req.db.rpc('set_todo_tags', { p_todo_id: row.id, p_names: tags }));
  res.status(201).json(await loadTodo(req.db, row.id));
});

app.patch('/api/todos/:id', async (req, res) => {
  const id = toId(req.params.id);
  const body = req.body || {};
  const patch = {};
  if (body.title !== undefined) {
    patch.title = text(body.title, 200);
    if (!patch.title) fail('제목을 입력해 주세요.');
  }
  if (body.memo !== undefined) patch.memo = text(body.memo, 2000);
  const priority = parsePriority(body.priority);
  if (priority !== undefined) patch.priority = priority;
  const due = parseDue(body.due_date);
  if (due !== undefined) patch.due_date = due;
  if (body.is_done !== undefined) {
    patch.is_done = body.is_done === true || body.is_done === 1;
    patch.done_at = patch.is_done ? new Date().toISOString() : null;
  }
  if (Object.keys(patch).length) {
    patch.updated_at = new Date().toISOString();
    const rows = must(await req.db.from('todos').update(patch).eq('id', id).select('id'));
    if (!rows.length) fail('할 일을 찾을 수 없어요.', 404); // 남의 할 일이면 RLS 때문에 0행
  }
  const tags = parseTagNames(body.tags);
  if (tags !== undefined) must(await req.db.rpc('set_todo_tags', { p_todo_id: id, p_names: tags }));
  res.json(await loadTodo(req.db, id));
});

app.delete('/api/todos/:id', async (req, res) => {
  const rows = must(await req.db.from('todos').delete().eq('id', toId(req.params.id)).select('id'));
  if (!rows.length) fail('할 일을 찾을 수 없어요.', 404);
  must(await req.db.rpc('prune_tags'));
  res.status(204).end();
});

app.get('/api/tags', async (req, res) => {
  const rows = must(await req.db.from('tags').select('id, name, color, todo_tags(count)').order('name'));
  res.json(rows.map(({ todo_tags, ...g }) => ({ ...g, count: todo_tags?.[0]?.count ?? 0 })));
});

// ---------- 계획 시간표 (타이틀이 있는 반복 템플릿) ----------
const TEMPLATE_COLUMNS = 'id, name, repeat_days, start_date, created_at, template_blocks(id, template_id, title, start_min, end_min)';
function shapeTemplate({ template_blocks, ...t }) {
  return { ...t, blocks: (template_blocks || []).sort((a, b) => a.start_min - b.start_min || a.id - b.id) };
}
async function loadTemplate(db, id) {
  const row = must(await db.from('plan_templates').select(TEMPLATE_COLUMNS).eq('id', id).maybeSingle());
  if (!row) fail('계획표를 찾을 수 없어요.', 404);
  return shapeTemplate(row);
}
function blockRows(templateId, blocks) {
  if (!Array.isArray(blocks)) fail('blocks 는 배열이어야 해요.');
  if (blocks.length > MAX_BLOCKS) fail(`블록은 ${MAX_BLOCKS}개까지 만들 수 있어요.`);
  const rows = [];
  for (const b of blocks) {
    const title = text(b?.title, 100);
    if (!title) fail('블록 이름을 입력해 주세요.');
    for (const [s, e] of blockParts(toMin(b.start_min, '시작'), toMin(b.end_min, '끝')))
      rows.push({ template_id: templateId, title, start_min: s, end_min: e });
  }
  return rows;
}

app.get('/api/templates', async (req, res) => {
  const rows = must(await req.db.from('plan_templates').select(TEMPLATE_COLUMNS).order('id'));
  res.json(rows.map(shapeTemplate));
});

app.post('/api/templates', async (req, res) => {
  const b = req.body || {};
  const name = text(b.name, 50);
  if (!name) fail('계획표 타이틀을 입력해 주세요.');
  const repeat = parseRepeat(b.repeat_days) ?? '0000000';
  const blocks = b.blocks ? blockRows(0, b.blocks) : [];
  const t = must(
    await req.db.from('plan_templates').insert({ name, repeat_days: repeat, start_date: localToday() }).select('id').single()
  );
  if (blocks.length) must(await req.db.from('template_blocks').insert(blocks.map((x) => ({ ...x, template_id: t.id }))));
  res.status(201).json(await loadTemplate(req.db, t.id));
});

app.patch('/api/templates/:id', async (req, res) => {
  const id = toId(req.params.id);
  const b = req.body || {};
  const patch = {};
  if (b.name !== undefined) {
    patch.name = text(b.name, 50);
    if (!patch.name) fail('계획표 타이틀을 입력해 주세요.');
  }
  const repeat = parseRepeat(b.repeat_days);
  if (repeat !== undefined) patch.repeat_days = repeat;
  if (Object.keys(patch).length) {
    const rows = must(await req.db.from('plan_templates').update(patch).eq('id', id).select('id'));
    if (!rows.length) fail('계획표를 찾을 수 없어요.', 404);
  }
  res.json(await loadTemplate(req.db, id));
});

// 계획표를 지워도 이미 실제 시간표로 가져온 칸과 체크 기록은 남습니다.
app.delete('/api/templates/:id', async (req, res) => {
  const rows = must(await req.db.from('plan_templates').delete().eq('id', toId(req.params.id)).select('id'));
  if (!rows.length) fail('찾을 수 없어요.', 404);
  res.status(204).end();
});

app.post('/api/templates/:id/blocks', async (req, res) => {
  const t = await loadTemplate(req.db, toId(req.params.id));
  must(await req.db.from('template_blocks').insert(blockRows(t.id, [req.body || {}])));
  res.status(201).json(await loadTemplate(req.db, t.id));
});

app.delete('/api/template-blocks/:id', async (req, res) => {
  const rows = must(await req.db.from('template_blocks').delete().eq('id', toId(req.params.id)).select('id'));
  if (!rows.length) fail('찾을 수 없어요.', 404);
  res.status(204).end();
});

// ---------- 실제 시간표 (타이틀 골라 이행 체크) ----------
const ACTUAL_COLUMNS = 'id, template_id, template_block_id, title, act_date, start_min, end_min, from_plan, is_done, checked_at, memo';

app.get('/api/day', async (req, res) => {
  const date = req.query.date;
  if (!isDate(date)) fail('date 는 YYYY-MM-DD 형식이어야 해요.');
  // 반복 요일에 맞는 계획표는 그 날짜에 한 번만 자동으로 가져옴 (지운 칸이 되살아나지 않음)
  must(await req.db.rpc('auto_apply', { p_from: date, p_to: date }));
  const [blocks, applies, templates] = await Promise.all([
    req.db.from('actual_blocks').select(ACTUAL_COLUMNS).eq('act_date', date).order('start_min').order('id'),
    req.db.from('template_applies').select('template_id').eq('apply_date', date),
    req.db.from('plan_templates').select('id, name, repeat_days').order('id'),
  ]);
  const applied = new Set(must(applies).map((r) => r.template_id));
  res.json({
    date,
    blocks: must(blocks),
    templates: must(templates).map((t) => ({ ...t, applied: applied.has(t.id) })),
  });
});

// 계획표를 이 날짜로 가져오기 (반복 요일이 아닌 날, 또는 빠진 칸을 다시 채울 때)
app.post('/api/day/apply', async (req, res) => {
  const b = req.body || {};
  if (!isDate(b.date)) fail('날짜를 선택해 주세요.');
  const added = must(await req.db.rpc('apply_template', { p_template_id: toId(b.template_id, 'template_id'), p_date: b.date }));
  res.status(201).json({ added });
});

// 계획에 없던 일 직접 기록 (기록하는 순간 "했음"으로 저장)
app.post('/api/actual-blocks', async (req, res) => {
  const b = req.body || {};
  const title = text(b.title, 200);
  if (!title) fail('한 일을 입력해 주세요.');
  if (!isDate(b.date)) fail('날짜를 선택해 주세요.');
  const memo = text(b.memo, 1000);
  const now = new Date().toISOString();
  const rows = splitRange(b.date, toMin(b.start_min, '시작'), toMin(b.end_min, '끝')).map(([d, s, e]) => ({
    title,
    act_date: d,
    start_min: s,
    end_min: e,
    from_plan: false,
    is_done: true,
    checked_at: now,
    memo,
  }));
  const ids = must(await req.db.from('actual_blocks').insert(rows).select('id')).map((r) => r.id);
  res.status(201).json({ ids });
});

// 체크(했음/안 했음), 실제로 한 시간·메모 고치기
app.patch('/api/actual-blocks/:id', async (req, res) => {
  const id = toId(req.params.id);
  const row = must(await req.db.from('actual_blocks').select(ACTUAL_COLUMNS).eq('id', id).maybeSingle());
  if (!row) fail('찾을 수 없어요.', 404);
  const b = req.body || {};
  const patch = {};
  if (b.is_done !== undefined) {
    if (typeof b.is_done !== 'boolean') fail('is_done 은 true/false 여야 해요.');
    patch.is_done = b.is_done;
    patch.checked_at = b.is_done ? new Date().toISOString() : null;
  }
  const start = b.start_min === undefined ? row.start_min : toMin(b.start_min, '시작');
  const end = b.end_min === undefined ? row.end_min : toMin(b.end_min, '끝');
  if (end <= start) fail('끝 시간이 시작보다 늦어야 해요.');
  if (b.start_min !== undefined) patch.start_min = start;
  if (b.end_min !== undefined) patch.end_min = end;
  if (b.memo !== undefined) patch.memo = text(b.memo, 1000);
  if (!Object.keys(patch).length) return res.json(row);
  res.json(must(await req.db.from('actual_blocks').update(patch).eq('id', id).select(ACTUAL_COLUMNS).single()));
});

app.delete('/api/actual-blocks/:id', async (req, res) => {
  const rows = must(await req.db.from('actual_blocks').delete().eq('id', toId(req.params.id)).select('id'));
  if (!rows.length) fail('찾을 수 없어요.', 404);
  res.status(204).end();
});

// ---------- 이행률 ----------
// ?from=YYYY-MM-DD&to=YYYY-MM-DD  (주간·월간 모두 이 API 사용)
// - 할 일 이행률: 마감일이 기간 안인 할 일 중 완료한 비율
// - 시간표 이행률: 기간 안에 가져온 계획 칸 중 체크한 비율 (오늘까지의 반복 계획은 자동으로 가져와 셈)
app.get('/api/stats', async (req, res) => {
  const { from, to } = req.query;
  if (!isDate(from) || !isDate(to) || from > to || addDays(from, 62) < to) fail('from/to 날짜가 올바르지 않아요.');
  const last = to < localToday() ? to : localToday();
  if (from <= last) must(await req.db.rpc('auto_apply', { p_from: from, p_to: last }));

  const [todoDays, ttDays] = await Promise.all([
    req.db.from('v_completion_daily').select('day, planned, done').gte('day', from).lte('day', to),
    req.db.from('v_timetable_daily').select('day, planned, done, planned_min, done_min').gte('day', from).lte('day', to),
  ]);
  const td = must(todoDays);
  const tt = must(ttDays);
  const sum = (rows, k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
  const rate = (d, p) => (p ? Math.round((d / p) * 100) : null);

  const byDay = new Map();
  for (const r of [...td, ...tt.filter((x) => x.planned > 0)]) {
    const cur = byDay.get(r.day) || { day: r.day, planned: 0, done: 0 };
    cur.planned += r.planned;
    cur.done += r.done;
    byDay.set(r.day, cur);
  }
  const todo = { planned: sum(td, 'planned'), done: sum(td, 'done') };
  const timetable = { planned: sum(tt, 'planned'), done: sum(tt, 'done') };
  res.json({
    from,
    to,
    planned: todo.planned + timetable.planned,
    done: todo.done + timetable.done,
    rate: rate(todo.done + timetable.done, todo.planned + timetable.planned),
    todo: { ...todo, rate: rate(todo.done, todo.planned) },
    timetable: {
      ...timetable,
      rate: rate(timetable.done, timetable.planned),
      plan_minutes: sum(tt, 'planned_min'),
      done_minutes: sum(tt, 'done_min'),
    },
    daily: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)),
  });
});

app.use('/api', (req, res) => res.status(404).json({ error: '없는 API 예요.' }));

// ---------- 화면 ----------
app.use(express.static(path.join(ROOT, 'public')));

// ---------- 오류 처리 ----------
app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON 형식이 올바르지 않아요.' });
  if (err?.name === 'TypeError' && /fetch/i.test(err.message)) {
    console.error(err);
    return res.status(502).json({ error: 'Supabase 에 연결할 수 없어요. 인터넷 연결과 SUPABASE_URL 을 확인해 주세요.' });
  }
  console.error(err);
  res.status(500).json({ error: '서버 오류가 났어요.' });
});

app.listen(PORT, HOST, () => {
  console.log(`ToDo 앱: ${APP_URL}`);
  console.log(`저장소: Supabase (${new URL(SUPABASE_URL).host}) · publishable 키 + 사용자 토큰 → RLS 적용`);
});
