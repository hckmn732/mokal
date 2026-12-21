// Model stream: reading SSE events and splitting the text into lines.
// Pure (no Chrome API), tested on its own.
//
// - parseSSE(chunks): chunks = async iterable of text chunks (already
//   decoded). Yields { event, data } for each complete event. An event
//   can be cut anywhere between two chunks, even in the middle of a "\r\n".
// - LineSplitter: receives the model text in chunks, returns each line as soon
//   as it is complete (one command per line, executed without waiting for the end).

export async function* parseSSE(chunks) {
  let buf = '';
  let event = '';
  let data = [];
  const flush = function* () {
    if (data.length || event) yield { event: event || 'message', data: data.join('\n') };
    event = '';
    data = [];
  };
  for await (const chunk of chunks) {
    buf += chunk;
    let i;
    // A "\r" at the end of a chunk may be followed by a "\n" in the next chunk.
    while ((i = buf.search(/\r\n|\r|\n/)) >= 0) {
      if (buf[i] === '\r' && i === buf.length - 1) break;
      const line = buf.slice(0, i);
      buf = buf.slice(i + (buf[i] === '\r' && buf[i + 1] === '\n' ? 2 : 1));
      if (line === '') { yield* flush(); continue; }
      if (line.startsWith(':')) continue; // comment (heartbeat from some servers)
      const colon = line.indexOf(':');
      const field = colon < 0 ? line : line.slice(0, colon);
      let value = colon < 0 ? '' : line.slice(colon + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
    }
  }
  if (buf && !buf.startsWith(':')) {
    const colon = buf.indexOf(':');
    if (colon >= 0 && buf.slice(0, colon) === 'data') data.push(buf.slice(colon + 1).replace(/^ /, ''));
  }
  yield* flush();
}

// Cleans a model line: spaces, bullets, backticks. Nothing else:
// the line is still matched against a closed list of verbs (lines.js).
export function cleanLine(raw) {
  let s = String(raw).trim();
  if (/^```/.test(s)) return '';
  s = s.replace(/^[-*•]\s+/, '');
  if (s.length > 1 && s.startsWith('`') && s.endsWith('`')) s = s.slice(1, -1).trim();
  return s;
}

export class LineSplitter {
  #buf = '';

  // Returns the complete lines contained in this chunk (possibly none).
  push(text) {
    this.#buf += text;
    const parts = this.#buf.split(/\r?\n/);
    this.#buf = parts.pop();
    return parts.map(cleanLine).filter(Boolean);
  }

  // End of stream: the last line, even without a trailing newline.
  end() {
    const last = cleanLine(this.#buf);
    this.#buf = '';
    return last ? [last] : [];
  }
}
