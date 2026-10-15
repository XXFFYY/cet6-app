/** Keep source paragraph boundaries before normalizing soft PDF line wraps. */
export function readingParagraphs(passage: { paragraphs?: string[]; text?: string }): string[] {
  const source = passage.paragraphs?.length ? passage.paragraphs : [passage.text || '']
  return source.flatMap(text => text.split(/\r?\n[\t ]*\r?\n(?:[\t ]*\r?\n)*/))
    .map(text => text.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
}
