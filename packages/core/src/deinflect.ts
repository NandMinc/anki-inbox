/** A dictionary form a conjugated word could come from, and the kind of word it then has to be. */
export interface Deinflected {
  term: string;
  type: WordType;
}
export type WordType = 'v1' | 'v5' | 'vs' | 'vk' | 'adj-i';

interface Rule {
  from: string;
  to: string;
  type: WordType;
  /** What the conjugated form conjugates like in turn (食べたい is an adjective); null if it doesn't. */
  as: WordType | null;
}

/** What follows each verb stem. Anything missing here just goes to the user's Yomitan instead. */
const AFTER = {
  a: { ない: 'adj-i', ないで: null, ず: null, ずに: null, ぬ: null, ん: null },
  i: {
    '': null, ます: null, ました: null, ません: null, ませんでした: null, ましょう: null, なさい: null, ながら: null, そう: null,
    たい: 'adj-i', すぎる: 'v1', やすい: 'adj-i', にくい: 'adj-i', づらい: 'adj-i',
  },
  te: { て: null, てる: 'v1', ている: 'v1', ています: null, てください: null, てしまう: 'v5', ておく: 'v5', ていく: 'v5', てくる: 'vk', てある: 'v5', てみる: 'v1', ちゃう: 'v5' },
  ta: { た: null, たら: null, たり: null },
} as const satisfies Record<string, Record<string, WordType | null>>;

const RULES: Rule[] = [];
const add = (to: string, type: WordType, stem: string, endings: Record<string, WordType | null>) => {
  for (const [ending, as] of Object.entries(endings)) RULES.push({ from: stem + ending, to, type, as });
};
const voiced = (endings: Record<string, WordType | null>) =>
  Object.fromEntries(Object.entries(endings).map(([ending, as]) => [ending.replace(/^て/, 'で').replace(/^ちゃ/, 'じゃ').replace(/^た/, 'だ'), as]));

// Dictionary ending, its a/i/e/o stems, and the start of its て and た forms
for (const [u, a, i, e, o, te] of ['うわいえおっ', 'くかきけこい', 'ぐがぎげごい', 'すさしせそし', 'つたちてとっ', 'ぬなにねのん', 'ぶばびべぼん', 'むまみめもん', 'るらりれろっ'].map((row) => [...row] as [string, string, string, string, string, string])) {
  const soft = 'ぐぬぶむ'.includes(u);
  add(u, 'v5', a, { ...AFTER.a, れる: 'v1', せる: 'v1', される: 'v1' });
  add(u, 'v5', i, AFTER.i);
  add(u, 'v5', e, { '': null, ば: null, る: 'v1' });
  add(u, 'v5', o, { う: null });
  add(u, 'v5', te, soft ? voiced(AFTER.te) : AFTER.te);
  add(u, 'v5', te, soft ? voiced(AFTER.ta) : AFTER.ta);
}
for (const [stem, to] of [['行っ', '行く'], ['いっ', 'いく']] as const) add(to, 'v5', stem, { ...AFTER.te, ...AFTER.ta });
add('る', 'v1', '', { ...AFTER.a, ...AFTER.i, ...AFTER.te, ...AFTER.ta, られる: 'v1', れる: 'v1', させる: 'v1', れば: null, よう: null, ろ: null, よ: null });
add('する', 'vs', 'し', { ...AFTER.a, ...AFTER.i, ...AFTER.te, ...AFTER.ta, よう: null, ろ: null });
add('する', 'vs', '', { される: 'v1', させる: 'v1', すれば: null, せよ: null, せず: null, せずに: null });
for (const [to, i, a] of [['来る', '来', '来'], ['くる', 'き', 'こ']] as const) {
  add(to, 'vk', i, { ...AFTER.i, ...AFTER.te, ...AFTER.ta });
  add(to, 'vk', a, { ...AFTER.a, られる: 'v1', れる: 'v1', させる: 'v1', よう: null, い: null });
}
add('来る', 'vk', '来', { れば: null });
add('くる', 'vk', 'く', { れば: null });
add('い', 'adj-i', '', { くない: 'adj-i', かった: null, かったら: null, くて: null, く: null, ければ: null, さ: null, そう: null, すぎる: 'v1' });

/** Every dictionary form `text` could be a conjugation of. The caller checks each against a real dictionary. */
export function deinflect(text: string): Deinflected[] {
  const found = new Map<string, Deinflected>();
  const walk = (current: string, needs: WordType | null, depth: number) => {
    for (const { from, to, type, as } of RULES) {
      if (needs !== null && as !== needs) continue;
      if (!current.endsWith(from)) continue;
      const stem = current.slice(0, current.length - from.length);
      // する and くる are whole words on their own; every other ending needs something in front of it.
      if (!stem && to.length < 2) continue;
      const term = stem + to;
      const key = `${term} ${type}`;
      if (term === text || found.has(key)) continue;
      found.set(key, { term, type });
      if (depth < 5) walk(term, type, depth + 1);
    }
  };
  walk(text, null, 1);
  return [...found.values()];
}
