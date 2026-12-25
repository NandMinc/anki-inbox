export interface Config {
  host: string;
  port: number;
  publicUrl: string;
  database: string;
  /** Made by scripts/build-dictionary.ts. Without it, words wait for the PC to look them up. */
  dictionary: string;
  /** For Google Images, when Irasutoya has no picture. Optional. */
  serpapiKey: string | null;
  google: { clientId: string; clientSecret: string } | null;
  /** Lower-case emails that may use the site. */
  allowedEmails: Set<string>;
  /** Email signed in by /auth/dev without Google. Local use only. */
  devUser: string | null;
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const host = env.HOST || '127.0.0.1';
  const port = Number(env.PORT || 4680);
  const publicUrl = new URL(env.PUBLIC_URL || `http://localhost:${port}`).origin;
  const devUser = env.DEV_LOGIN === '1' ? 'dev@localhost' : null;
  if (devUser && (!['127.0.0.1', 'localhost', '::1'].includes(host) || new URL(publicUrl).hostname !== 'localhost')) {
    throw new Error('DEV_LOGIN skips sign-in, so it only works on localhost. Remove it, or unset HOST and PUBLIC_URL.');
  }
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = env;
  const allowedEmails = new Set((env.ALLOWED_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean));
  if (devUser) allowedEmails.add(devUser);
  if (new URL(publicUrl).hostname !== 'localhost') {
    const missing = Object.entries({ GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret, ALLOWED_EMAILS: allowedEmails.size })
      .filter(([, value]) => !value).map(([name]) => name);
    if (missing.length) throw new Error(`Set ${missing.join(', ')}. Without them nobody can sign in.`);
    if (!publicUrl.startsWith('https:')) throw new Error('PUBLIC_URL must start with https://. Google sign-in needs it.');
  }
  return {
    host, port, publicUrl, devUser, allowedEmails,
    dictionary: env.DICTIONARY || 'dictionary.db',
    serpapiKey: env.SERPAPI_KEY || null,
    database: env.DATABASE || 'anki-inbox.db',
    google: clientId && clientSecret ? { clientId, clientSecret } : null,
  };
}
