function escapeHTML(text: string): string {
  return text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
}

function renderInline(text: string): string {
  // Escape every text fragment. Code spans stay literal, including Markdown and HTML.
  const pattern = /`([^`\n]+)`|\*\*([^\n]+?)\*\*/g
  let html = '', offset = 0
  for (const match of text.matchAll(pattern)) {
    html += escapeHTML(text.slice(offset, match.index))
    html += match[1] !== undefined
      ? `<code class="md-code">${escapeHTML(match[1])}</code>`
      : `<strong>${escapeHTML(match[2]).replace(/`([^`\n]+)`/g, '<code class="md-code">$1</code>')}</strong>`
    offset = match.index! + match[0].length
  }
  return html + escapeHTML(text.slice(offset))
}

function listItem(line: string) {
  const match = /^\s{0,3}(?:([-*])\s+|(\d{1,9})[.)]\s+)(.*)$/.exec(line)
  return match ? { tag: match[1] ? 'ul' : 'ol', number: match[2], text: match[3] } : null
}

/** A small, text-only Markdown renderer. Raw HTML, URLs and attributes are never trusted. */
export function renderMarkdown(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const blocks: string[] = []
  let index = 0
  const startsBlock = (line: string) => !!listItem(line) || /^\s{0,3}(>|#{1,6}\s|```)/.test(line)
  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) { index++; continue }
    if (/^\s{0,3}```/.test(line)) {
      index++
      const code: string[] = []
      while (index < lines.length && !/^\s{0,3}```/.test(lines[index])) code.push(lines[index++])
      if (index < lines.length) index++
      blocks.push(`<pre class="md-code-block"><code>${escapeHTML(code.join('\n'))}</code></pre>`)
      continue
    }
    const heading = /^\s{0,3}#{1,6}\s+(.+)$/.exec(line)
    if (heading) { blocks.push(`<h4>${renderInline(heading[1])}</h4>`); index++; continue }
    if (/^\s{0,3}>/.test(line)) {
      const quote: string[] = []
      while (index < lines.length && /^\s{0,3}>/.test(lines[index])) quote.push(lines[index++].replace(/^\s{0,3}> ?/, ''))
      blocks.push(`<blockquote class="md-quote">${renderInline(quote.join('\n'))}</blockquote>`)
      continue
    }
    const first = listItem(line)
    if (first) {
      const items: string[] = []
      let item = listItem(lines[index])
      while (item && item.tag === first.tag) {
        const content = [item.text]
        index++
        while (index < lines.length && /^\s{2,}\S/.test(lines[index]) && !startsBlock(lines[index])) content.push(lines[index++].trimStart())
        items.push(`<li>${renderInline(content.join('\n'))}</li>`)
        item = index < lines.length ? listItem(lines[index]) : null
      }
      const start = first.tag === 'ol' ? ` start="${Number(first.number)}"` : ''
      blocks.push(`<${first.tag}${start}>${items.join('')}</${first.tag}>`)
      continue
    }
    const paragraph = [line]
    index++
    while (index < lines.length && lines[index].trim() && !startsBlock(lines[index])) paragraph.push(lines[index++])
    blocks.push(`<p>${renderInline(paragraph.join('\n'))}</p>`)
  }
  return blocks.join('')
}
