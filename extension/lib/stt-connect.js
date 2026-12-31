// Dictation services, worker side (Dec 30 2026): is the chosen one ready, and a connection for it.
//
// The key never leaves the worker: it only serves here, in the header of one request that returns
// a token. The offscreen document gets that token, which opens one connection, once.

import { t, getLang, SPEECH_LOCALE } from './i18n.js';
import { getKey } from './keys.js';
import { hasConsent } from './settings.js';
import { sttSlot } from './services.js';
import { sttService, sttWay, sttName } from './stt.js';

// The language you speak to Mokal: the voice setting, or the interface's when it is 'auto'.
export const langOf = (vs) => (!vs?.lang || vs.lang === 'auto' ? getLang() : vs.lang);

const DEADLINE_MS = 15000;
const FISH_SESSION_S = 4 * 3600;
const GOOGLE_SOCKET = '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';

const no = (code, message, more = {}) => ({ ok: false, code, message, ...more });

// Address, key, consent, Chrome's permission. rec: voiceRecipient or liveRecipient (lib/settings.js).
export async function sttReady(s, rec) {
  const svc = sttService(s);
  const consent = rec.kind === 'live' ? 'live_consent_required' : 'voice_consent_required';
  if (svc.provider !== 'navigateur') {
    if (!svc.baseUrl || !svc.model) return no('transcription_not_configured', t('voice.sttNotConfigured'));
    if (!(await getKey(sttSlot(s)))) return no('transcription_no_key', t('voice.sttNoKeyService', { service: sttName(svc) }));
  }
  if (!(await hasConsent(rec))) return no(consent, t(rec.kind === 'live' ? 'voice.liveConsentAsk' : 'voice.consentAsk'), { recipient: rec });
  if (svc.provider !== 'navigateur' && !(await chrome.permissions.contains({ origins: [`${rec.origin}/*`] }))) {
    return no(consent, t('voice.chromeNotAllowed', { origin: rec.origin }), { recipient: rec });
  }
  return { ok: true };
}

async function post(url, headers, body) {
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(DEADLINE_MS), credentials: 'omit' });
  } catch (e) {
    return no('transcription_unreachable', t('voice.sttImpossible', { why: e.name === 'TimeoutError' ? t('voice.noAnswerIn', { s: DEADLINE_MS / 1000 }) : t('voice.serviceUnreachable') }));
  }
  const json = await res.json().catch(() => null);
  if (res.ok) return { ok: true, json };
  const code = json?.code ?? json?.reason ?? json?.error?.status ?? '';
  // A classic Fish key, or one without the right to transcribe: the message says what to tick.
  if (code === 'classic_key_cannot_mint' || code === 'api_key_scope_forbidden') return no('transcription_refused', t('voice.fishScopedKey'));
  const why = t({ 401: 'voice.errKeyRefused', 403: 'voice.errAccessDenied', 404: 'voice.errNotFound', 429: 'voice.errTooMany' }[res.status] ?? (res.status >= 500 ? 'voice.errServiceDown' : 'voice.errRefused'));
  return no('transcription_refused', t('voice.sttImpossibleStatus', { why, status: res.status }));
}

const socket = (base) => base.replace(/^http/, 'ws').replace(/\/+$/, '');
const inMinutes = (n) => new Date(Date.now() + n * 60000).toISOString();

const OPEN = {
  // use 'live': Fish hears by itself where a sentence ends and who speaks; the button: we say when.
  async fish(svc, key, { lang, use }) {
    const r = await post(`${svc.baseUrl}/auth/tokens`, { authorization: `Bearer ${key}` }, { scopes: ['stt:write'], ttl_seconds: 60, max_session_duration_seconds: FISH_SESSION_S });
    if (!r.ok) return r;
    return {
      token: r.json?.token,
      url: `${socket(svc.baseUrl)}/asr/realtime?model=${encodeURIComponent(svc.model)}`,
      protocols: ['bearer', r.json?.token],
      hello: {
        type: 'config',
        audio: { format: 'pcm_s16le', sample_rate: 16000, channels: 1 },
        language_hints: [lang.split('-')[0]],
        turn_detection: { mode: use === 'live' ? 'auto' : 'manual' },
        results: { drafts: true, diarize: false, tag_audio_events: false, verbatim: false, primary_speaker: true },
      },
    };
  },
  async gemini(svc, key, { lang }) {
    const model = `models/${svc.model}`;
    // The setup given with the token is the only one in force: Google ignores the connection's
    // (reference of auth_tokens, fieldMask). It must be whole, "we say where a sentence ends" included.
    const setup = {
      model,
      generationConfig: { responseModalities: ['TEXT'] },
      realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
      inputAudioTranscription: { languageCodes: [SPEECH_LOCALE[lang] ?? lang] },
    };
    const r = await post(`${svc.baseUrl}/auth_tokens`, { 'x-goog-api-key': key }, { uses: 1, expireTime: inMinutes(30), newSessionExpireTime: inMinutes(1), bidiGenerateContentSetup: setup });
    if (!r.ok) return r;
    return {
      token: r.json?.name,
      url: `${socket(svc.baseUrl).replace(/\/v1beta$/, '')}${GOOGLE_SOCKET}?access_token=${encodeURIComponent(r.json?.name)}`,
      protocols: [],
      hello: { setup },
    };
  },
  async openai(svc, key, { lang }) {
    const transcription = { model: svc.model, languages: [lang.split('-')[0]] };
    const r = await post(`${svc.baseUrl}/realtime/client_secrets`, { authorization: `Bearer ${key}` }, {
      expires_after: { anchor: 'created_at', seconds: 60 },
      session: { type: 'transcription', audio: { input: { format: { type: 'audio/pcm', rate: 24000 }, transcription, turn_detection: null } } },
    });
    if (!r.ok) return r;
    const token = r.json?.value ?? r.json?.client_secret?.value;
    return { token, url: `${socket(svc.baseUrl)}/realtime?intent=transcription`, protocols: ['realtime', `openai-insecure-api-key.${token}`], hello: null };
  },
};

// Asked by the offscreen document each time it opens a connection. use: 'live' | 'micro'.
export async function openConnection(s, use) {
  const svc = sttService(s);
  if (sttWay(s) !== 'direct') return no('transcription_not_configured', t('voice.sttNotConfigured'));
  const key = await getKey(sttSlot(s));
  if (!key) return no('transcription_no_key', t('voice.sttNoKeyService', { service: sttName(svc) }));
  const r = await OPEN[svc.provider](svc, key, { lang: langOf(s.voice), use });
  if (r.ok === false) return r;
  if (typeof r.token !== 'string' || !r.token) return no('transcription_unreadable', t('voice.sttNoToken'));
  return { ok: true, url: r.url, protocols: r.protocols, hello: r.hello };
}
