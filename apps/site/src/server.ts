import { serve } from '@hono/node-server';
import { createApp } from './app.ts';
import { startBacklog } from './backlog.ts';
import { loadConfig } from './config.ts';
import { openDictionary } from './dictionary.ts';
import { Store } from './store.ts';

let config;
try {
  config = loadConfig(process.env);
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
const store = new Store(config.database);
const dictionary = openDictionary(config.dictionary);
const server = serve({ fetch: createApp(config, store, { siteLooksFirst: dictionary !== null }).fetch, hostname: config.host, port: config.port }, () => {
  console.log(`Anki Inbox: ${config.publicUrl}`);
  if (!dictionary) console.log(`No dictionary at ${config.dictionary}, so words wait for the PC. To make one: npm run dictionary`);
  if (!config.google && !config.devUser) console.log('Nobody can sign in yet: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (or DEV_LOGIN=1) in .env.');
});
const stopBacklog = dictionary && startBacklog(store, dictionary, (message) => console.log(message));
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    stopBacklog?.();
    server.close(() => { store.close(); dictionary?.close(); process.exit(0); });
  });
}
