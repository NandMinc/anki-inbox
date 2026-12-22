import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';
import { Store } from './store.ts';

const config = loadConfig(process.env);
const store = new Store(config.database);
const server = serve({ fetch: createApp(config, store).fetch, hostname: config.host, port: config.port }, () => {
  console.log(`Anki Inbox: ${config.publicUrl}`);
  if (!config.google && !config.devUser) console.log('Nobody can sign in yet: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (or DEV_LOGIN=1) in .env.');
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.close(() => { store.close(); process.exit(0); }));
}
