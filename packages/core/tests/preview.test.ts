import { expect, it } from 'vitest';
import { cardPreview, PREVIEW_LIMITS } from '../src/index.ts';

const node = (content: unknown, data?: Record<string, string>) => ({ tag: 'span', content, data });

it('lists Jitendex meanings with their labels, without cross-references or examples', () => {
  const entry = { type: 'structured-content', content: [
    node([node('noun', { code: 'n' }), node('', { code: 'x' }), node('kana', { code: 'uk' }), node([
      node([node([node('painful'), node('bitter')], { content: 'glossary' }), node('hard to ...', { content: 'xref-glossary' })]),
      node(node(node('cold'), { content: 'glossary' })),
    ])]),
    node([node('verb', { code: 'v' }), node([node(['to ', node('hurt')])], { content: 'glossary' })]),
  ] };
  expect(cardPreview([{ entries: [entry] }], '1253', '例').senses).toEqual([
    { tags: ['noun', 'kana'], text: 'painful; bitter' }, { text: 'cold' }, { tags: ['verb'], text: 'to hurt' },
  ]);
});

it('falls back to plain text for other dictionaries', () => {
  expect(cardPreview([{ entries: ['cat', { type: 'text', text: 'feline' }, node(node('kitty'))] }]).senses).toEqual([{ text: 'cat' }, { text: 'feline' }, { text: 'kitty' }]);
});

it('hides a missing frequency and stays within the limits the site accepts', () => {
  const preview = cardPreview([{ entries: Array(50).fill('x'.repeat(999)) }], '9999999', 'あ'.repeat(2000));
  expect(preview.frequency).toBeUndefined();
  expect(preview.senses).toHaveLength(PREVIEW_LIMITS.senses);
  expect(preview.senses[0]?.text).toHaveLength(PREVIEW_LIMITS.text);
  expect(preview.example).toHaveLength(PREVIEW_LIMITS.example);
});
