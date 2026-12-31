// Streaming request to a provider: timeouts, named errors, clocks.
//
// - First byte: 20 s at most (well under the worker's 30 s idle timeout;
//   the tasks.js heartbeat keeps it alive anyway). After that, 45 s at
//   most without receiving anything (providers send "ping" events while
//   the model is thinking).
// - Every error carries a stable code and a clear sentence naming the
//   provider. The text returned by the provider is cut at 200 characters;
//   the caller (providers.js) applies the secrets filter to it.
// - Clocks: "send" = from sending to the first byte; "think" = the time
//   spent waiting for the rest of the stream (not the time spent running the lines).

import { MokalError } from '../errors.js';
import { t, getLang, SPEECH_LOCALE } from '../i18n.js';

export const deadlines = { firstByteMs: 20000, stallMs: 45000 };
export function setDeadlines(d) { Object.assign(deadlines, d); }

const secs = (ms) => `${(ms / 1000).toLocaleString(SPEECH_LOCALE[getLang()], { maximumFractionDigits: 1 })} s`;
const cut = (s) => {
  const x = String(s ?? '').replace(/\s+/g, ' ').trim();
  return x.length > 200 ? `${x.slice(0, 200)}…` : x;
};

const TYPE_STATUS = {
  invalid_request_error: 400, authentication_error: 401, billing_error: 402, permission_error: 403,
  not_found_error: 404, request_too_large: 413, rate_limit_error: 429, api_error: 500,
  timeout_error: 504, overloaded_error: 529,
};

// HTTP error (or "error" event in the stream) → named error.
export function httpError(status, providerMessage, who, type, apiCode) {
  const st = status ?? TYPE_STATUS[type] ?? 0;
  const said = cut(providerMessage);
  const tail = said ? t('voice.providerSaid', { said }) : '';
  if (st === 401 && /^CORS requests are not allowed/i.test(said)) {
    return new MokalError('browser_forbidden', t('voice.browserForbidden', { who: String(who), tail }), { status: st });
  }
  const w = { who: String(who) };
  const table = {
    400: ['request_rejected', t('voice.http400', w)],
    401: ['key_rejected', t('voice.http401', w)],
    402: ['facturation', t('voice.http402', w)],
    403: ['access_denied', t('voice.http403', w)],
    404: ['model_not_found', t('voice.http404', w)],
    413: ['request_too_large', t('voice.http413', w)],
    429: ['rate_limited', t('voice.http429', w)],
    504: ['provider_slow', t('voice.http504', w)],
    529: ['provider_overloaded', t('voice.http529', w)],
  };
  const [code, message] = table[st] ?? (st >= 500
    ? ['provider_down', t('voice.httpDown', { ...w, status: st })]
    : ['provider_failure', t('voice.httpFailure', { ...w, status: st ? ` (${st})` : '' })]);
  return new MokalError(code, `${message}${tail}`, { status: st, ...(apiCode && { apiCode }) });
}

// Yields the stream text in chunks. signal: the task's stop. onSent: bytes of the request.
export async function* streamText({ url, headers, body, signal, who, clock = () => {}, onSent = () => {} }) {
  const ctl = new AbortController();
  const onStop = () => ctl.abort();
  signal?.addEventListener('abort', onStop, { once: true });
  let timer = null;
  let timedOut = null;
  const arm = (ms, code, message) => {
    clearTimeout(timer);
    timer = setTimeout(() => { timedOut = new MokalError(code, message, { delaiMs: ms }); ctl.abort(); }, ms);
  };
  const failure = (e) => {
    if (signal?.aborted) return new MokalError('aborted', t('voice.requestAborted'));
    if (timedOut) return timedOut;
    if (e instanceof MokalError) return e;
    return new MokalError('network', t('voice.cannotReach', { who: String(who), message: String(e?.message ?? e) }));
  };
  const t0 = performance.now();
  const mute = ['model_silent', t('voice.modelSilent', { who: String(who), time: secs(deadlines.firstByteMs) })];
  let reader = null;
  try {
    arm(deadlines.firstByteMs, ...mute);
    const payload = JSON.stringify(body);
    onSent(new TextEncoder().encode(payload).length);
    let res;
    try {
      res = await fetch(url, { method: 'POST', headers, body: payload, signal: ctl.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
    } catch (e) { throw failure(e); }
    if (!res.ok) {
      let text = '';
      try { text = await res.text(); } catch (e) { throw failure(e); }
      let err = null;
      try { err = JSON.parse(text)?.error; } catch { /* not JSON */ }
      throw httpError(res.status, typeof err === 'string' ? err : err?.message ?? text, who, err?.type, err?.details?.error_code);
    }
    reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let first = true;
    let waiting = 0;
    try {
      for (;;) {
        const r0 = performance.now();
        let chunk;
        try { chunk = await reader.read(); } catch (e) { throw failure(e); }
        clearTimeout(timer);
        const now = performance.now();
        if (first) { clock('envoyer', now - t0); first = false; } else waiting += now - r0;
        if (chunk.done) break;
        yield chunk.value; // while the lines run, no timeout is running
        arm(deadlines.stallMs, 'stream_stalled', t('voice.streamStalled', { who: String(who), time: secs(deadlines.stallMs) }));
      }
    } finally {
      clock('penser', waiting);
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onStop);
    if (reader) reader.cancel().catch(() => {});
    ctl.abort(); // closes the connection if it is still open (stop, error)
  }
}
