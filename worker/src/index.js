// Worker Cloudflare : garde la connexion à Google Agenda, pour que l'appli n'ait plus à rouvrir la fenêtre Google
// toutes les heures.
//
// Google ne donne un « jeton de renouvellement » (durable) qu'à un serveur, qui garde le secret du client OAuth.
// Le Worker est ce serveur. Il ne touche jamais aux agendas : l'appli appelle l'API Google Agenda elle-même, avec
// les jetons d'accès (valables une heure) qu'il lui donne.
//
//  - GET  /login?n=…&r=…[&h=…][&ret=1] : ouvre la page de consentement Google.
//      n   : identifiant aléatoire choisi par l'appli pour cette connexion, qui lui sert à en récupérer le résultat ;
//      r   : adresse de l'appli (sur une origine autorisée) ;
//      h   : adresse Gmail du compte, pour le présélectionner ;
//      ret : l'appli a été quittée (fenêtre bloquée) : revenir à r à la fin.
//  - GET  /callback : retour de Google. Le jeton de renouvellement est rangé dans KV sous un identifiant de session
//    aléatoire, et le résultat (session + premier jeton d'accès) est mis de côté 10 minutes pour l'appli.
//  - POST /claim  (Authorization: Bearer <n>) : le résultat de la connexion n, une seule fois. 204 tant qu'il
//    n'est pas prêt : l'appli redemande. Elle n'a pas besoin que la fenêtre Google puisse lui écrire (ce qui
//    échoue dans une appli installée sur téléphone) ; quand c'est possible, la page de fin lui écrit quand même,
//    pour aller plus vite.
//  - POST /token  (Authorization: Bearer <session>) : un jeton d'accès Google tout neuf.
//  - POST /logout (Authorization: Bearer <session>) : oublie la session de cet appareil.
//
// Les identifiants (n, session) ne sont jamais rangés tels quels : les clés KV sont leur empreinte SHA-256.
//
// Réglages (wrangler.toml) : GOOGLE_CLIENT_ID, ALLOWED_ORIGINS (origines de l'appli, séparées par des virgules),
// le stockage KV SESSIONS. Secret (npx wrangler secret put GOOGLE_CLIENT_SECRET) : le secret du client OAuth.

const SCOPES = [
  'https://www.googleapis.com/auth/calendar.app.created',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
];
const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const PENDING_TTL = 600; // secondes : durée de vie d'une connexion en cours et de son résultat

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (request.method === 'OPTIONS') return preflight(request, env);
      if (request.method === 'GET' && url.pathname === '/login') return await login(url, env);
      if (request.method === 'GET' && url.pathname === '/callback') return await callback(url, env);
      if (request.method === 'POST' && url.pathname === '/claim') return await claim(request, env);
      if (request.method === 'POST' && url.pathname === '/token') return await token(request, env);
      if (request.method === 'POST' && url.pathname === '/logout') return await logout(request, env);
      if (url.pathname === '/') return new Response('NextClap : connexion à Google Agenda.', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      return new Response('Introuvable', { status: 404 });
    } catch (e) {
      console.error(e);
      return json(request, env, { error: 'server_error' }, 500);
    }
  },
};

// ---------- Origines autorisées (CORS) ----------
const origins = env => (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
// Adresse de l'appli où revenir : seulement sur une origine autorisée.
function allowedReturn(r, env) {
  try {
    const u = new URL(r);
    return origins(env).includes(u.origin) ? u.origin + u.pathname : null;
  } catch { return null; }
}
function cors(request, env) {
  const o = request.headers.get('Origin');
  return o && origins(env).includes(o) ? { 'Access-Control-Allow-Origin': o, Vary: 'Origin' } : {};
}
function preflight(request, env) {
  return new Response(null, {
    status: 204,
    headers: {
      ...cors(request, env),
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization',
      'Access-Control-Max-Age': '86400',
    },
  });
}
const json = (request, env, body, status = 200) => new Response(body === null ? null : JSON.stringify(body), {
  status,
  headers: { ...(body === null ? {} : { 'Content-Type': 'application/json' }), 'Cache-Control': 'no-store', ...cors(request, env) },
});
// Les appels de l'appli doivent venir d'une origine autorisée (le navigateur l'indique, on ne peut pas la falsifier
// depuis une page).
const fromApp = (request, env) => origins(env).includes(request.headers.get('Origin'));

// ---------- Identifiants ----------
const ID = /^[\w-]{20,100}$/;
function randomId() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function key(prefix, id) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
  return prefix + [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join('');
}
function bearer(request) {
  const m = /^Bearer\s+(\S+)$/.exec(request.headers.get('Authorization') || '');
  return m && ID.test(m[1]) ? m[1] : null;
}

// ---------- Connexion ----------
async function login(url, env) {
  const n = url.searchParams.get('n') || '';
  const r = allowedReturn(url.searchParams.get('r'), env);
  if (!ID.test(n) || !r) return new Response('Demande non valable', { status: 400 });
  const state = randomId();
  await env.SESSIONS.put(await key('st:', state), JSON.stringify({ n, r, ret: url.searchParams.get('ret') === '1' }), { expirationTtl: PENDING_TTL });
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${url.origin}/callback`,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline', // pour recevoir le jeton de renouvellement
    prompt: 'consent', // Google ne le redonne qu'avec le consentement
    include_granted_scopes: 'true',
    state,
  });
  const hint = url.searchParams.get('h');
  if (hint && /^[^\s@]+@[^\s@]+$/.test(hint)) q.set('login_hint', hint);
  return Response.redirect(`${GOOGLE_AUTH}?${q}`, 302);
}

async function callback(url, env) {
  const state = url.searchParams.get('state') || '';
  const stKey = await key('st:', state);
  const st = ID.test(state) ? JSON.parse(await env.SESSIONS.get(stKey) || 'null') : null;
  if (!st) return page(null, { error: 'Demande expirée : recommence depuis l’appli.' });
  await env.SESSIONS.delete(stKey);

  const finish = async result => {
    await env.SESSIONS.put(await key('c:', st.n), JSON.stringify(result), { expirationTtl: PENDING_TTL });
    return page(st, result);
  };
  if (url.searchParams.get('error')) {
    return finish({ error: url.searchParams.get('error') === 'access_denied' ? 'Accès à l’agenda refusé' : 'Connexion Google impossible' });
  }
  const res = await fetch(GOOGLE_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: url.searchParams.get('code') || '',
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${url.origin}/callback`,
      grant_type: 'authorization_code',
    }),
  });
  const t = await res.json().catch(() => ({}));
  if (!res.ok || !t.access_token) {
    console.error('Échange du code refusé', res.status, t.error);
    return finish({ error: 'Connexion Google impossible' });
  }
  const granted = (t.scope || '').split(' ');
  if (!SCOPES.every(s => granted.includes(s))) return finish({ error: 'Il faut cocher les deux accès à l’agenda' });
  if (!t.refresh_token) return finish({ error: 'Google n’a pas donné d’accès durable : recommence' });
  const session = randomId();
  await env.SESSIONS.put(await key('s:', session), JSON.stringify({ refresh: t.refresh_token, at: Date.now() }));
  return finish({ session, token: t.access_token, expiresIn: t.expires_in });
}

// Page de fin. Fenêtre ouverte par l'appli : elle lui passe le résultat et se ferme. Sinon (fenêtre bloquée, ou
// téléphone), elle revient à l'appli ou invite à y revenir : l'appli récupère le résultat avec /claim.
function page(st, result) {
  const origin = st ? new URL(st.r).origin : null;
  const msg = JSON.stringify(st ? { type: 'sorties-auth', n: st.n, ...result } : null).replace(/</g, '\\u003c');
  const text = result.error ? escapeHtml(result.error) : 'Google Agenda est connecté. Tu peux revenir à l’appli.';
  const html = `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>NextClap</title>
<body style="margin:0;font:16px/1.5 system-ui,sans-serif;background:#101218;color:#EEF0F5;display:grid;place-items:center;min-height:100vh;text-align:center;padding:24px;box-sizing:border-box">
<div><p style="font-size:40px;margin:0">🍿</p><p>${text}</p>
${st ? `<p><a href="${escapeHtml(st.r)}" style="color:#F5B83D">Revenir à NextClap</a></p>` : ''}</div>
<script>
const m = ${msg}, o = ${JSON.stringify(origin)}, back = ${st?.ret ? JSON.stringify(st.r) : 'null'};
try { if (m && window.opener) { window.opener.postMessage(m, o); window.close(); } } catch (e) {}
if (back) location.replace(back);
</script></body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}
const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Résultat d'une connexion, pour l'appli qui l'a lancée (une seule fois).
async function claim(request, env) {
  const n = bearer(request);
  if (!n || !fromApp(request, env)) return json(request, env, { error: 'bad_request' }, 400);
  const k = await key('c:', n);
  const result = await env.SESSIONS.get(k);
  if (!result) return json(request, env, null, 204);
  await env.SESSIONS.delete(k);
  return json(request, env, JSON.parse(result));
}

// ---------- Jeton d'accès ----------
async function token(request, env) {
  const session = bearer(request);
  if (!session || !fromApp(request, env)) return json(request, env, { error: 'no_session' }, 401);
  const k = await key('s:', session);
  const s = JSON.parse(await env.SESSIONS.get(k) || 'null');
  if (!s) return json(request, env, { error: 'no_session' }, 401);
  const res = await fetch(GOOGLE_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: s.refresh,
      grant_type: 'refresh_token',
    }),
  });
  const t = await res.json().catch(() => ({}));
  if (!res.ok || !t.access_token) {
    // Accès retiré dans le compte Google, ou expiré (appli Google restée « En test ») : la session ne sert plus.
    if (t.error === 'invalid_grant') {
      await env.SESSIONS.delete(k);
      return json(request, env, { error: 'no_session' }, 401);
    }
    console.error('Renouvellement refusé', res.status, t.error);
    return json(request, env, { error: 'google_error' }, 502);
  }
  // Google donne parfois un nouveau jeton de renouvellement : on garde le plus récent.
  if (t.refresh_token && t.refresh_token !== s.refresh) await env.SESSIONS.put(k, JSON.stringify({ ...s, refresh: t.refresh_token }));
  return json(request, env, { token: t.access_token, expiresIn: t.expires_in });
}

// Déconnexion de cet appareil : sa session est oubliée. Les autres appareils restent connectés (pour tout retirer :
// myaccount.google.com > Sécurité > Applications tierces connectées).
async function logout(request, env) {
  const session = bearer(request);
  if (session && fromApp(request, env)) await env.SESSIONS.delete(await key('s:', session));
  return json(request, env, { ok: true });
}
