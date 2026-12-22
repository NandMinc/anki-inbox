import { createHash, randomBytes } from 'node:crypto';

export interface GoogleLogin { url: string; state: string; verifier: string }
export interface GoogleUser { subject: string; email: string }
interface Client { clientId: string; clientSecret: string }

export function startLogin({ clientId }: Client, redirectUri: string): GoogleLogin {
  const state = randomBytes(24).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email', state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', prompt: 'select_account',
  }).toString();
  return { url: url.toString(), state, verifier };
}

export async function finishLogin({ clientId, clientSecret }: Client, redirectUri: string, code: string, verifier: string): Promise<GoogleUser> {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, code, code_verifier: verifier, grant_type: 'authorization_code' }),
  });
  if (!response.ok) throw new Error(`Google refused the sign-in (${response.status}).`);
  const { id_token: idToken } = (await response.json()) as { id_token: string };
  return readIdToken(idToken, clientId);
}

/** The token comes straight from Google over TLS, so its signature needn't be checked, only its claims. */
export function readIdToken(idToken: string, clientId: string, now = Date.now()): GoogleUser {
  const claims = JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString()) as Record<string, unknown>;
  const issuerOk = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
  if (!issuerOk || claims.aud !== clientId || Number(claims.exp) * 1000 < now) throw new Error('Google sent an invalid sign-in token.');
  if (claims.email_verified !== true || typeof claims.email !== 'string' || typeof claims.sub !== 'string') throw new Error('That Google account has no verified email.');
  return { subject: `google:${claims.sub}`, email: claims.email.toLowerCase() };
}
