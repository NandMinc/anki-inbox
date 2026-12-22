/** Short English meaning from Yomitan definitions, enough to tell two readings apart. */
export function shortGloss(definitions: { entries?: unknown[] }[], limit = 4): string | undefined {
  const glosses: string[] = [];
  for (const { entries = [] } of definitions) {
    for (const entry of entries) {
      if (typeof entry === 'string') glosses.push(entry);
      else collect(entry, glosses);
    }
  }
  const unique = [...new Set(glosses.map((g) => g.trim()).filter(Boolean))].slice(0, limit);
  return unique.length ? unique.join('; ').slice(0, 160) : undefined;
}

/** Jitendex marks its meaning lists with data.content = "glossary". */
function collect(node: unknown, into: string[]): void {
  if (Array.isArray(node)) return node.forEach((child) => collect(child, into));
  if (typeof node !== 'object' || node === null) return;
  const { content, data } = node as { content?: unknown; data?: { content?: string } };
  if (data?.content === 'glossary') {
    for (const item of Array.isArray(content) ? content : [content]) into.push(textOf(item));
  } else {
    collect(content, into);
  }
}

function textOf(node: unknown): string {
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(textOf).join('');
  return typeof node === 'object' && node !== null ? textOf((node as { content?: unknown }).content) : '';
}
