import { parseArgs } from 'node:util';
import { ankiClient } from './anki.ts';
import { addCard, buildCard, pickFormat } from './pipeline.ts';
import { yomitanClient } from './yomitan.ts';

const USAGE = `Usage:
  npm run pc -- doctor
  npm run pc -- preview <word> [--reading <kana>] [--term <spelling>] [--sentence <text>]
  npm run pc -- add <word>     (same options; adds the card, then syncs Anki)`;

const yomitan = yomitanClient(process.env.YOMITAN_URL ?? 'http://127.0.0.1:19633');
const anki = ankiClient(process.env.ANKI_URL ?? 'http://127.0.0.1:8765');
const loadFormat = async () => pickFormat(await yomitan.cardFormats(), process.env.CARD_FORMAT);

async function doctor(): Promise<void> {
  const checks: [string, () => Promise<string>][] = [
    ['Yomitan API', async () => `version ${await yomitan.version()}`],
    ['Card format', async () => { const f = await loadFormat(); return `"${f.name}": deck "${f.deck}", note type "${f.model}"`; }],
    ['AnkiConnect', async () => `version ${await anki.version()}`],
  ];
  for (const [name, check] of checks) {
    try {
      console.log(`ok    ${name}: ${await check()}`);
    } catch (error) {
      process.exitCode = 1;
      console.log(`FAIL  ${name}: ${(error as Error).message}`);
    }
  }
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { reading: { type: 'string' }, term: { type: 'string' }, sentence: { type: 'string' } },
  });
  const [command, text] = positionals;
  if (command === 'doctor') return doctor();
  if ((command !== 'preview' && command !== 'add') || !text) throw new Error(USAGE);

  const capture = { text, sentence: values.sentence, source: { kind: 'cli' } };
  const result = await buildCard(yomitan, await loadFormat(), capture, { term: values.term, reading: values.reading });
  if (result.kind === 'not-found') throw new Error(`${text}: not in your Yomitan dictionaries.`);
  if (result.kind === 'ambiguous') {
    const options = result.candidates.map((c) => `  --term ${c.term} --reading ${c.reading}`).join('\n');
    throw new Error(`${text} has several matches. Pick one:\n${options}`);
  }

  const { note, media } = result.card;
  if (command === 'preview') {
    console.log(`Deck: ${note.deckName}\nNote type: ${note.modelName}\nMedia files: ${media.length}`);
    for (const [name, html] of Object.entries(note.fields)) {
      console.log(`- ${name}: ${html.length > 200 ? `${html.slice(0, 200)}... (${html.length} chars)` : html}`);
    }
    return;
  }

  const added = await addCard(anki, result.card);
  if (added.kind === 'rejected') throw new Error(`${text}: not added (${added.reason}).`);
  console.log(`Added ${text} to "${note.deckName}" (note ${added.noteId}).`);
  await anki.sync();
  console.log('Synced.');
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
