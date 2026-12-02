// Normalise office formats into something the readers accept. Claude takes PDF,
// images and text natively; Ollama takes text and images. Word is neither, so a
// .docx becomes text here — with TABLES KEPT AS ROWS ("cell | cell | cell"),
// because invoice lines, price grids and volume schedules live in Word tables
// and a flattened paragraph soup loses which number belongs to which column.
// The original file is stored and served unchanged; only the model sees text.

import mammoth from 'mammoth';

export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const DOC = 'application/msword';

export class UnsupportedFormat extends Error {
  constructor(message) { super(message); this.code = 'unsupported_format'; }
}

/** @returns {Promise<{ buf: Buffer, mime: string, converted?: string, notes?: string[] }>} */
export async function toReadable(buf, mime, fileName = '') {
  const ext = fileName.toLowerCase().split('.').pop();
  if (mime === DOCX || ext === 'docx') {
    const { value: html, messages } = await mammoth.convertToHtml({ buffer: buf });
    const text = htmlToText(html);
    if (!text.trim()) throw new UnsupportedFormat('Word document contains no text (only images?) — save it as PDF');
    const notes = messages.filter((m) => m.type === 'warning').slice(0, 3).map((m) => m.message);
    if (/<img/i.test(html)) notes.push('Embedded images in the Word file were not read; only its text and tables.');
    return { buf: Buffer.from(text, 'utf8'), mime: 'text/plain', converted: 'docx', notes };
  }
  if (mime === DOC || ext === 'doc') {
    throw new UnsupportedFormat('Old Word format (.doc) — save it as .docx or PDF and drop it again');
  }
  return { buf, mime };
}

/** Minimal, dependency-free HTML → text that keeps paragraphs, lists and table rows. */
export function htmlToText(html) {
  return html
    // Word wraps every cell's content in <p>: collapse each cell to one line
    // first, or a row's values end up on separate lines.
    .replace(/<(td|th)([^>]*)>([\s\S]*?)<\/\1>/gi, (_, tag, attrs, inner) => `<${tag}${attrs}>${inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()}</${tag}>`)
    .replace(/<\/(td|th)>\s*<(td|th)[^>]*>/gi, ' | ')
    .replace(/<tr[^>]*>/gi, '\n').replace(/<\/tr>/gi, '')
    .replace(/<li[^>]*>/gi, '\n• ')
    .replace(/<\/(p|h[1-6]|table|ul|ol)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
