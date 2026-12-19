import crypto from 'node:crypto';
import { Router } from 'express';
import { db } from '../db/connection.js';
import { signToken, verifyToken } from '../utils/jwt.js';
import { verifyPassword } from '../utils/password.js';

export const oauthRouter = Router();

interface AuthorizationCode {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  userId: string;
  email: string;
  companyId: string;
  expiresAt: number;
}

const authorizationCodes = new Map<string, AuthorizationCode>();

oauthRouter.get('/.well-known/oauth-authorization-server', (req, res) => {
  const origin = publicOrigin(req);
  res.json({
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code'],
    token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post'],
    code_challenge_methods_supported: ['S256'],
  });
});

oauthRouter.get('/.well-known/oauth-protected-resource/mcp', (req, res) => {
  const origin = publicOrigin(req);
  res.json({
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
  });
});

oauthRouter.get('/.well-known/oauth-protected-resource', (req, res) => {
  const origin = publicOrigin(req);
  res.json({
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
  });
});

function publicOrigin(req: any): string {
  const configured = process.env.PUBLIC_API_URL?.replace(/\/$/, '');
  if (configured) return configured;
  const proto = (req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
  const host = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  return `${proto}://${host}`;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function timingSafeEqualText(received: string, expected: string): boolean {
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function oauthClient(req: any) {
  const clientId = process.env.GEMINI_OAUTH_CLIENT_ID || 'billing-gemini-web';
  const clientSecret = process.env.GEMINI_OAUTH_CLIENT_SECRET;
  if (!clientSecret) return { error: 'GEMINI_OAUTH_CLIENT_SECRET is not configured', clientId };
  return { clientId, clientSecret };
}

function redirectUris(): string[] {
  return (process.env.OAUTH_REDIRECT_URIS || process.env.GEMINI_OAUTH_REDIRECT_URI || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
}

function authorizePage(req: any): string {
  const clientId = escapeHtml(req.query.client_id);
  const redirectUri = escapeHtml(req.query.redirect_uri);
  const state = escapeHtml(req.query.state);
  const scope = escapeHtml(req.query.scope);
  const codeChallenge = escapeHtml(req.query.code_challenge);
  const codeChallengeMethod = escapeHtml(req.query.code_challenge_method);

  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect Billing App</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#f8fafc;margin:0;color:#0f172a}
main{max-width:520px;margin:48px auto;background:white;border:1px solid #e2e8f0;border-radius:12px;padding:28px;box-shadow:0 8px 24px #0f172a14}
label{display:block;font-size:14px;font-weight:600;margin-top:16px}input,select,button{box-sizing:border-box;width:100%;margin-top:6px;padding:10px;border-radius:8px;border:1px solid #cbd5e1;font-size:14px}
button{background:#4f46e5;color:white;border:0;font-weight:700;cursor:pointer}button.secondary{background:#e2e8f0;color:#334155;margin-bottom:8px}
.error{color:#b91c1c;font-size:14px}.hint{color:#64748b;font-size:13px}
</style></head><body><main>
<h1>Connect Billing App</h1><p class="hint">Sign in and choose the company Gemini will access.</p>
<form id="login">
<label>Email<input name="email" type="email" required></label>
<label>Password<input name="password" type="password" required></label>
<button class="secondary" type="button" id="load">Load companies</button>
</form>
<form method="post" action="/oauth/authorize/approve">
<input type="hidden" name="client_id" value="${clientId}">
<input type="hidden" name="redirect_uri" value="${redirectUri}">
<input type="hidden" name="state" value="${state}">
<input type="hidden" name="scope" value="${scope}">
<input type="hidden" name="code_challenge" value="${codeChallenge}">
<input type="hidden" name="code_challenge_method" value="${codeChallengeMethod}">
<input type="hidden" name="email" id="email">
<input type="hidden" name="password" id="password">
<label>Company<select name="company_id" id="companies" required><option value="">Load companies first</option></select></label>
<p id="error" class="error"></p>
<button type="submit">Authorize</button>
</form>
<script>
const login=document.querySelector('#login'), companies=document.querySelector('#companies'), error=document.querySelector('#error');
document.querySelector('#load').onclick=async()=>{
 error.textContent='';
 const data=new FormData(login);
 const response=await fetch('/oauth/authorize/companies',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:data.get('email'),password:data.get('password')})});
 const result=await response.json();
 if(!response.ok){error.textContent=result.error||'Sign-in failed';return}
 document.querySelector('#email').value=data.get('email');
 document.querySelector('#password').value=data.get('password');
 companies.innerHTML='<option value="">Select a company</option>'+result.companies.map(c=>'<option value="'+c.id+'">'+c.name+' ('+c.role+')</option>').join('');
};
</script></main></body></html>`;
}

oauthRouter.get('/authorize', (req, res) => {
  const client = oauthClient(req);
  if ('error' in client) return res.status(503).send(client.error);
  const clientId = String(req.query.client_id || '');
  const redirectUri = String(req.query.redirect_uri || '');
  if (clientId !== client.clientId) return res.status(400).send('Invalid OAuth client');
  if (!redirectUris().includes(redirectUri)) return res.status(400).send('Invalid redirect URI');
  if (String(req.query.code_challenge_method || '') !== 'S256') return res.status(400).send('S256 PKCE is required');
  res.type('html').send(authorizePage(req));
});

oauthRouter.post('/authorize/companies', async (req, res) => {
  const email = String(req.body.email || '').toLowerCase();
  const password = String(req.body.password || '');
  const user = await db.prepare(`SELECT id, email, password_hash, is_active FROM users WHERE email = ?`).get(email) as any;
  if (!user || !user.is_active || !(await verifyPassword(password, user.password_hash))) {
    res.status(401).json({ error: 'Invalid email or password' });
    return;
  }
  const rows = await db.prepare(
    `SELECT c.id, c.name, ucr.role
     FROM user_company_roles ucr JOIN companies c ON c.id = ucr.company_id
     WHERE ucr.user_id = ? ORDER BY c.name`
  ).all(user.id) as Array<{ id: string; name: string; role: string }>;
  res.json({ companies: rows });
});

oauthRouter.post('/authorize/approve', async (req, res) => {
  const client = oauthClient(req);
  if ('error' in client) return res.status(503).send(client.error);
  const clientId = String(req.body.client_id || '');
  const redirectUri = String(req.body.redirect_uri || '');
  if (clientId !== client.clientId || !redirectUris().includes(redirectUri)) {
    res.status(400).send('Invalid OAuth client or redirect URI');
    return;
  }

  const email = String(req.body.email || '').toLowerCase();
  const password = String(req.body.password || '');
  const companyId = String(req.body.company_id || '');
  const user = await db.prepare(`SELECT id, email, password_hash, is_active FROM users WHERE email = ?`).get(email) as any;
  if (!user || !user.is_active || !(await verifyPassword(password, user.password_hash))) {
    res.status(401).send('Invalid email or password');
    return;
  }
  const membership = await db.prepare(
    `SELECT role FROM user_company_roles WHERE user_id = ? AND company_id = ?`
  ).get(user.id, companyId) as { role: string } | undefined;
  if (!membership) {
    res.status(403).send('User does not have access to that company');
    return;
  }

  const code = crypto.randomBytes(32).toString('base64url');
  authorizationCodes.set(code, {
    clientId,
    redirectUri,
    codeChallenge: String(req.body.code_challenge || ''),
    userId: user.id,
    email: user.email,
    companyId,
    expiresAt: Date.now() + 10 * 60 * 1000,
  });
  const location = new URL(redirectUri);
  location.searchParams.set('code', code);
  if (req.body.state) location.searchParams.set('state', String(req.body.state));
  res.redirect(location.toString());
});

oauthRouter.post('/token', (req, res) => {
  const client = oauthClient(req);
  if ('error' in client) return res.status(503).json({ error: 'temporarily_unavailable', error_description: client.error });

  const authorization = String(req.headers.authorization || '');
  let basicClientId = '';
  let basicSecret = '';
  if (authorization.startsWith('Basic ')) {
    const credentials = Buffer.from(authorization.slice(6), 'base64').toString();
    const separator = credentials.indexOf(':');
    basicClientId = credentials.slice(0, separator);
    basicSecret = credentials.slice(separator + 1);
  }
  const clientId = String(req.body.client_id || basicClientId || '');
  const clientSecret = String(req.body.client_secret || basicSecret || '');
  if (clientId !== client.clientId || !timingSafeEqualText(clientSecret, client.clientSecret)) {
    res.status(401).json({ error: 'invalid_client' });
    return;
  }
  if (req.body.grant_type !== 'authorization_code') {
    res.status(400).json({ error: 'unsupported_grant_type' });
    return;
  }

  const code = String(req.body.code || '');
  const record = authorizationCodes.get(code);
  if (!record || record.expiresAt < Date.now()) {
    authorizationCodes.delete(code);
    res.status(400).json({ error: 'invalid_grant' });
    return;
  }
  if (record.clientId !== clientId || record.redirectUri !== String(req.body.redirect_uri || '')) {
    res.status(400).json({ error: 'invalid_grant' });
    return;
  }
  const verifier = String(req.body.code_verifier || '');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  if (!timingSafeEqualText(challenge, record.codeChallenge)) {
    res.status(400).json({ error: 'invalid_grant' });
    return;
  }

  authorizationCodes.delete(code);
  const oauthToken = signToken({
    userId: record.userId,
    email: record.email,
    companyId: record.companyId,
    purpose: 'mcp_oauth',
  } as any);
  res.json({
    access_token: oauthToken,
    token_type: 'Bearer',
    expires_in: 604800,
  });
});

