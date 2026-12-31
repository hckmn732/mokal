// Brain settings (provider, address, model) and sending consents.
//
// - Settings contain no secret: storage.local.
// - Consent: before anything is sent, the person sees
//   what goes to whom, and accepts. Consent is kept per recipient (origin of
//   the address) and per list of what is sent: a new recipient, or a
//   list that changes (images, for example), asks again.
// - The "Demo" provider sends nothing to anyone: no consent to ask for.

import { keyState, forgetKey, keySlots, reset as resetKeys } from './keys.js';
import { FIXED, FIXED_ADDR, brainSlot, customSlot, isSlot, liveSlot, slotForAddress, slotLabel, sttSlot } from './services.js';
import { normalizeHost } from './gate.js';
import { available as driveAvailable } from './drive.js';
import { GUARD_LABELS } from './features.js';
import { GUARD_NAMES, guard, guards as currentGuards, normalizeGuards, setGuards } from './guards.js';
import { MODES } from './state.js';
import { LANG_CHOICES, setLang, t } from './i18n.js';
import { anticipateSettings } from './anticipate.js';
import { scopeDefaults, SCOPES } from './scope-rule.js';

export const BLOCKED_MAX = 200;
const CUSTOMS_MAX = 20;

// Labels are getters: the text follows the interface language.
export const PROVIDERS = {
  demo: { get label() { return t('settings.providerDemo'); } },
  anthropic: { get label() { return t('settings.providerAnthropic'); } },
  // Dec 19 2026: ChatGPT (OpenAI's own service, fixed address); "openai" is now the
  // "other OpenAI-compatible service" (your address, your name for it).
  chatgpt: { label: 'ChatGPT' },
  openai: { get label() { return t('settings.providerOpenai'); } },
  // DeepSeek: OpenAI-compatible protocol, address and model preset
  // (api-docs.deepseek.com, Dec 17 2026: deepseek-flash sees images,
  // deepseek-v4-pro does not).
  deepseek: { label: 'DeepSeek' },
};

const FPS = [5, 15, 30, 60, 120];
const IMAGE_SIZES = ['ultra', 'econome', 'standard'];
export const DEFAULTS = {
  // By default, Anthropic with your API key. The Demo (nothing sent) and the
  // other providers remain available.
  provider: 'anthropic',
  // New installations: Claude Sonnet 5.5 (Q16, Dec 19 2026); an existing one keeps its model.
  // threads (trial, Dec 23 2026): Claude keeps the discussion a few minutes, only the new messages
  // are sent (lib/models/server-thread.js). Off: it changes what Anthropic keeps.
  anthropic: { baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-5-5', effort: 'medium', threads: false },
  // ChatGPT: model chosen from the list read at OpenAI (empty until then).
  chatgpt: { baseUrl: 'https://api.openai.com/v1', model: '', images: true },
  // The chosen "compatible" or "Other" service for the brain: name shown in the lists,
  // address, model, and the request format (openai, or anthropic: a minimal Messages request).
  // Its key is the key of its address (lib/services.js customSlot).
  openai: { name: '', baseUrl: '', model: '', images: false, format: 'openai' },
  // Lot 2 (Q15): the "Other" services you added, several possible: { name, baseUrl, format }.
  customs: [],
  // effort: DeepSeek's reasoning_effort (none: no thinking; high is their default).
  deepseek: { baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash', images: true, effort: 'high' },
  // Restricted sites: Mokal reads and does nothing there without your consent for the task.
  blocked: [],
  // Voice (phase 7). stt: 'openai' (/audio/transcriptions endpoint, with its
  // key) or 'navigateur' (Chrome's recognition: the audio goes to a service
  // we don't choose). reply: when Mokal speaks. voiceName: chosen local voice. OpenAI address
  // and model filled in: only the key remains to be given.
  voice: { stt: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'whisper-1', lang: 'auto', reply: 'voix', voiceName: '' },
  // Live (phase 8): OpenAI Realtime, temporary tokens only. Dec 19 2026: three voice
  // services to choose from (provider): OpenAI Realtime (fields at the top level, as
  // before), Gemini Live Duplex 1 and Fish realtime-1-mini. silenceStopS: Live stops
  // after this much silence (no task running). dailyCapUsd: estimated spend per day
  // (Gemini and Fish, billed by the minute); 0 = no cap.
  live: {
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1', model: 'gpt-realtime-2.1', voice: 'marin',
    gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-live-duplex-1', voice: 'Fola', thinking: 'low', vision: true, search: true },
    fish: { baseUrl: 'https://api.fish.audio/v1', model: 'realtime-1-mini', voice: '' },
    silenceStopS: 60,
    dailyCapUsd: 2,
  },
  // MCP (phase 9): connection to the local gateway, disabled by default.
  mcp: { enabled: false, port: 47821 },
  pillAll: true, // Dec 19 2026: the pill on every page by default (was R5, only where Mokal was called)
  // Dec 21 2026 (lib/scope.js): Mokal only in its tab group ("groupe") or on every page
  // ("partout", where pillAll still applies).
  portee: 'groupe',
  // Frames per second of the tab stream (continuous view, look): 5, 15, 30, 60 or 120.
  // What Mokal receives from Chrome; the brain gets at most one image per turn.
  fps: 30,
  // Interface language: 'auto' follows Chrome's, otherwise 'fr' or 'en'.
  lang: 'auto',
  // Listening (tab audio transcribed, screen gate, page text): its own setting, off by
  // default (A3, Dec 20 2026). The view is always continuous for a model that sees.
  ecoute: false,
  // Size of the images sent to the brain (phase 25): standard (1024 px) or
  // econome (640 px, tighter changed area); ultra (200 tokens at most, small texts drawn larger).
  image: 'econome',
  // Way of acting, kept when Chrome closes (review A6): Drive by default (Q6).
  mode: 'drive',
  // Turn limit of a task (Q36): 20 to 200.
  maxTurns: 60,
  welcomed: false, // first-launch card seen (R2)
  // Anticipation (Dec 21 2026): page read in advance (local), and one opt-in that sends before you
  // submit: the first turn prepared while you type (lib/anticipate.js).
  anticipate: anticipateSettings({}),
  spendAlert: 200000, // lot 7: pause after this many full-price tokens in one task (0: never)
  // Lot 8: security judge. Off until you tick it (decision 10); observe: answers logged only
  // (For developers); refuse: may refuse alone an action it attributes to the page (decision 8);
  // slot/model: '' = automatic choice (lib/judge.js pickJudge).
  judge: { on: false, observe: false, refuse: false, slot: '', model: '' },
};
// Lot 8: the judge's settings, booleans and a slot/model.
function normalizeJudge(j) {
  const d = DEFAULTS.judge;
  const o = j && typeof j === 'object' ? j : {};
  return {
    on: o.on === true, observe: o.observe === true, refuse: o.refuse === true,
    slot: typeof o.slot === 'string' && (o.slot === '' || isSlot(o.slot)) ? o.slot : d.slot,
    model: typeof o.model === 'string' ? o.model.trim().slice(0, 120) : d.model,
  };
}
// Spending alert (lot 7), in full-price tokens.
export const SPEND_MIN = 1000;
export const SPEND_MAX = 10000000;
export const TURNS_MIN = 20;
export const TURNS_MAX = 200;
export const LIVE_PROVIDERS = ['openai', 'gemini', 'fish'];
export const LIVE_LABELS = { openai: 'OpenAI Realtime', gemini: 'Gemini Live Duplex 1', fish: 'Fish realtime-1-mini' };
// The settings of the chosen voice service: address, model, voice.
export const liveService = (s) => (s.live.provider === 'openai' || !s.live[s.live.provider] ? { provider: 'openai', baseUrl: s.live.baseUrl, model: s.live.model, voice: s.live.voice } : { provider: s.live.provider, ...s.live[s.live.provider] });
export const LIVE_VOICES = ['marin', 'cedar', 'alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse'];
// Getters (enumerable): the labels follow the interface language.
export const STT = {
  get openai() { return t('settings.sttOpenai'); },
  get navigateur() { return t('settings.sttBrowser'); },
};
export const REPLIES = {
  get voix() { return t('settings.replyVoice'); },
  get toujours() { return t('settings.replyAlways'); },
  get jamais() { return t('settings.replyNever'); },
};
// Consent for the browser's recognition is stored under this name (no address).
export const BROWSER_STT = 'reconnaissance-du-navigateur';
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
export const DEEPSEEK_EFFORTS = ['none', 'low', 'high', 'max'];

let settings = null;
let consents = null;
let driveConsent = null; // { at }: consent for Drive (debugger), given in the panel only
let driveNo = false; // Drive declined once (M1): tasks then start in Guide without asking again
const listeners = new Set();
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

// One read at a time: two concurrent loads would each build their own object, and the
// later one would overwrite a change saved in between (seen on worker startup).
let loading = null;
// Forget the settings in memory: the next read takes them from storage again.
export function reload() { settings = null; }
function load() {
  if (settings) return Promise.resolve();
  loading ??= readSettings().finally(() => { loading = null; });
  return loading;
}

async function readSettings() {
  const got = await chrome.storage.local.get(['settings', 'consents', 'driveConsent', 'driveDeclined']);
  const s = got.settings ?? {};
  // The test build (flag set by test-hooks.js) keeps the Demo as default:
  // existing scenarios talk to no one. The real extension starts on
  // Anthropic.
  const testBuild = typeof globalThis !== 'undefined' && globalThis.__mokalTestBuild === true;
  settings = {
    provider: PROVIDERS[s.provider] ? s.provider : (testBuild ? 'demo' : DEFAULTS.provider),
    anthropic: { ...DEFAULTS.anthropic, ...(s.anthropic ?? {}) },
    chatgpt: { ...DEFAULTS.chatgpt, ...(s.chatgpt ?? {}) },
    openai: { ...DEFAULTS.openai, ...(s.openai ?? {}) },
    deepseek: { ...DEFAULTS.deepseek, ...(s.deepseek ?? {}) },
    customs: Array.isArray(s.customs) ? s.customs : [],
    blocked: Array.isArray(s.blocked) ? s.blocked : [],
    voice: { ...DEFAULTS.voice, ...(s.voice ?? {}) },
    live: {
      ...DEFAULTS.live, ...(s.live ?? {}),
      gemini: { ...DEFAULTS.live.gemini, ...(s.live?.gemini ?? {}) },
      fish: { ...DEFAULTS.live.fish, ...(s.live?.fish ?? {}) },
    },
    mcp: { ...DEFAULTS.mcp, ...(s.mcp ?? {}) },
    pillAll: s.pillAll !== false,
    ...scopeDefaults(s, { testBuild }),
    fps: FPS.includes(s.fps) ? s.fps : DEFAULTS.fps,
    lang: LANG_CHOICES.includes(s.lang) ? s.lang : DEFAULTS.lang,
    ecoute: s.ecoute === true,
    image: IMAGE_SIZES.includes(s.image) ? s.image : DEFAULTS.image,
    mode: MODES.includes(s.mode) ? s.mode : DEFAULTS.mode,
    maxTurns: Number.isInteger(s.maxTurns) && s.maxTurns >= TURNS_MIN && s.maxTurns <= TURNS_MAX ? s.maxTurns : DEFAULTS.maxTurns,
    anticipate: anticipateSettings(s),
    spendAlert: Number.isInteger(s.spendAlert) && (s.spendAlert === 0 || (s.spendAlert >= SPEND_MIN && s.spendAlert <= SPEND_MAX)) ? s.spendAlert : DEFAULTS.spendAlert,
    // First-launch card: shown once to a new installation (never to an existing one, nor in tests).
    welcomed: s.welcomed === true || testBuild,
    judge: normalizeJudge(s.judge),
    // Guardrails: saved values, otherwise the starting values of lib/features.js.
    guards: normalizeGuards(s.guards && typeof s.guards === 'object' ? s.guards : null),
  };
  setGuards(settings.guards);
  if (!s.guards) await chrome.storage.local.set({ settings }); // the choice above is made once
  setLang(settings.lang);
  consents = got.consents ?? {};
  driveConsent = got.driveConsent ?? null;
  driveNo = got.driveDeclined === true;
}

// One consent per recipient AND per use: the model (key = the origin alone, as
// before), voice ("voix|origine") and Live ("live|origine"). Stored by origin
// alone, the voice consent erased the model's when both went to the
// same address (OpenAI for the model and for transcription, for example).
export const consentKey = (kind, origin) => (kind === 'voix' || kind === 'live' || kind === 'juge' ? `${kind}|${origin}` : origin);
const USAGES = { voix: 'settings.usageVoice', live: 'settings.usageLive', juge: 'settings.usageJudge' };
export function splitConsentKey(key) {
  const i = key.indexOf('|');
  return i > 0 && USAGES[key.slice(0, i)] ? { kind: key.slice(0, i), origin: key.slice(i + 1), usage: t(USAGES[key.slice(0, i)]) } : { kind: null, origin: key, usage: t('settings.usageModel') };
}

export async function getSettings() {
  await load();
  return structuredClone(settings);
}

export const isLoopback = (host) => /^(127\.\d+\.\d+\.\d+|localhost|\[::1\])$/i.test(host);

function checkUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return null; }
  if (u.protocol === 'https:') return u;
  if (u.protocol === 'http:' && isLoopback(u.hostname)) return u; // local model only
  return null;
}

// Changes the settings (known fields only, validated).
export async function setSettings(patch) {
  await load();
  const next = structuredClone(settings);
  if (patch.provider !== undefined) {
    if (!PROVIDERS[patch.provider]) return { ok: false, code: 'unknown_provider', message: t('settings.errUnknownProvider', { value: String(patch.provider) }) };
    next.provider = patch.provider;
  }
  for (const p of ['anthropic', 'chatgpt', 'openai', 'deepseek']) {
    const v = patch[p];
    if (!v) continue;
    if (p === 'openai' && v.name !== undefined) next.openai.name = String(v.name).trim().slice(0, 40);
    if (v.baseUrl !== undefined) {
      const raw = String(v.baseUrl).trim();
      if (raw === '' && p === 'openai') next.openai.baseUrl = '';
      else {
        const u = checkUrl(raw);
        if (!u) return { ok: false, code: 'url_invalid', message: t('settings.errUrl') };
        next[p].baseUrl = u.href.replace(/\/+$/, '');
      }
    }
    if (v.model !== undefined) {
      const m = String(v.model).trim();
      if (m.length > 200 || /\s/.test(m)) return { ok: false, code: 'model_invalid', message: t('settings.errModel') };
      next[p].model = m;
    }
    if (p === 'anthropic' && v.effort !== undefined) {
      if (!EFFORTS.includes(v.effort)) return { ok: false, code: 'effort_invalid', message: t('settings.errEffort', { value: String(v.effort) }) };
      next[p].effort = v.effort;
    }
    if (p === 'anthropic' && v.threads !== undefined) next[p].threads = v.threads === true;
    if (p === 'deepseek' && v.effort !== undefined) {
      if (!DEEPSEEK_EFFORTS.includes(v.effort)) return { ok: false, code: 'effort_invalid', message: t('settings.errDeepseekEffort', { value: String(v.effort) }) };
      next[p].effort = v.effort;
    }
    if ((p === 'openai' || p === 'deepseek' || p === 'chatgpt') && v.images !== undefined) next[p].images = !!v.images;
    if (p === 'openai' && v.format !== undefined) {
      if (!['openai', 'anthropic'].includes(v.format)) return { ok: false, code: 'format_invalid', message: t('settings.errFormat', { value: String(v.format) }) };
      next.openai.format = v.format;
    }
  }
  if (patch.customs !== undefined) {
    if (!Array.isArray(patch.customs) || patch.customs.length > CUSTOMS_MAX) return { ok: false, code: 'customs_invalid', message: t('settings.errCustoms', { max: CUSTOMS_MAX }) };
    const list = [];
    for (const c of patch.customs) {
      const u = checkUrl(c?.baseUrl ?? '');
      if (!u) return { ok: false, code: 'url_invalid', message: t('settings.errUrl') };
      const format = c.format ?? 'openai';
      if (!['openai', 'anthropic'].includes(format)) return { ok: false, code: 'format_invalid', message: t('settings.errFormat', { value: String(format) }) };
      const baseUrl = u.href.replace(/\/+$/, '');
      if (list.some((x) => customSlot(x.baseUrl) === customSlot(baseUrl))) continue; // one service per address
      list.push({ name: String(c.name ?? '').trim().slice(0, 40) || u.host, baseUrl, format });
    }
    next.customs = list;
  }
  if (patch.voice) {
    const v = patch.voice;
    const nv = next.voice;
    if (v.stt !== undefined) {
      if (!STT[v.stt]) return { ok: false, code: 'transcription_unknown', message: t('settings.errStt', { value: String(v.stt) }) };
      nv.stt = v.stt;
    }
    if (v.baseUrl !== undefined) {
      const raw = String(v.baseUrl).trim();
      if (raw === '') nv.baseUrl = '';
      else {
        const u = checkUrl(raw);
        if (!u) return { ok: false, code: 'url_invalid', message: t('settings.errSttUrl') };
        nv.baseUrl = u.href.replace(/\/+$/, '');
      }
    }
    if (v.model !== undefined) {
      const m = String(v.model).trim();
      if (m.length > 200 || /\s/.test(m)) return { ok: false, code: 'model_invalid', message: t('settings.errSttModel') };
      nv.model = m;
    }
    if (v.lang !== undefined) {
      const l = String(v.lang).trim();
      if (l !== 'auto' && !/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(l)) return { ok: false, code: 'language_invalid', message: t('settings.errVoiceLang') };
      nv.lang = l;
    }
    if (v.reply !== undefined) {
      if (!REPLIES[v.reply]) return { ok: false, code: 'unknown_answer', message: t('settings.errReply', { value: String(v.reply) }) };
      nv.reply = v.reply;
    }
    if (v.voiceName !== undefined) nv.voiceName = String(v.voiceName).slice(0, 200);
  }
  if (patch.mcp) {
    if (patch.mcp.enabled !== undefined) next.mcp.enabled = !!patch.mcp.enabled;
    if (patch.mcp.port !== undefined) {
      const p = Number(patch.mcp.port);
      if (!Number.isInteger(p) || p < 1024 || p > 65535) return { ok: false, code: 'port_invalid', message: t('settings.errMcpPort') };
      next.mcp.port = p;
    }
  }
  if (patch.live) {
    const v = patch.live;
    const nl = next.live;
    if (v.baseUrl !== undefined) {
      const u = checkUrl(v.baseUrl);
      if (!u) return { ok: false, code: 'url_invalid', message: t('settings.errLiveUrl') };
      nl.baseUrl = u.href.replace(/\/+$/, '');
    }
    if (v.model !== undefined) {
      const m = String(v.model).trim();
      if (!m || m.length > 200 || /\s/.test(m)) return { ok: false, code: 'model_invalid', message: t('settings.errLiveModel') };
      nl.model = m;
    }
    if (v.voice !== undefined) {
      if (!LIVE_VOICES.includes(v.voice)) return { ok: false, code: 'unknown_voice', message: t('settings.errLiveVoice', { value: String(v.voice) }) };
      nl.voice = v.voice;
    }
    if (v.provider !== undefined) {
      if (!LIVE_PROVIDERS.includes(v.provider)) return { ok: false, code: 'unknown_provider', message: t('settings.errLiveProvider', { value: String(v.provider) }) };
      nl.provider = v.provider;
    }
    for (const svc of ['gemini', 'fish']) {
      const pv = v[svc];
      if (!pv) continue;
      const target = nl[svc];
      if (pv.baseUrl !== undefined) {
        const u = checkUrl(pv.baseUrl);
        if (!u) return { ok: false, code: 'url_invalid', message: t('settings.errLiveUrl') };
        target.baseUrl = u.href.replace(/\/+$/, '');
      }
      if (pv.model !== undefined) {
        const m = String(pv.model).trim();
        if (!m || m.length > 200 || /\s/.test(m)) return { ok: false, code: 'model_invalid', message: t('settings.errLiveModel') };
        target.model = m;
      }
      if (pv.voice !== undefined) {
        const vo = String(pv.voice).trim();
        const ok = svc === 'fish' ? (vo === '' || /^[0-9a-f]{32}$/.test(vo)) : /^[A-Za-z][A-Za-z-]{0,39}$/.test(vo);
        if (!ok) return { ok: false, code: 'unknown_voice', message: t('settings.errLiveVoice', { value: vo }) };
        target.voice = vo;
      }
      if (svc === 'gemini') {
        if (pv.thinking !== undefined) {
          if (!['low', 'medium', 'high'].includes(pv.thinking)) return { ok: false, code: 'unknown_thinking', message: t('settings.errLiveThinking') };
          target.thinking = pv.thinking;
        }
        if (pv.vision !== undefined) target.vision = !!pv.vision;
        if (pv.search !== undefined) target.search = !!pv.search;
      }
    }
    if (v.silenceStopS !== undefined) {
      const n = Number(v.silenceStopS);
      if (!Number.isInteger(n) || n < 30 || n > 600) return { ok: false, code: 'silence_invalid', message: t('settings.errLiveSilence') };
      nl.silenceStopS = n;
    }
    if (v.dailyCapUsd !== undefined) {
      const n = Number(v.dailyCapUsd);
      if (!Number.isFinite(n) || n < 0 || n > 100) return { ok: false, code: 'cap_invalid', message: t('settings.errLiveCap') };
      nl.dailyCapUsd = Math.round(n * 100) / 100;
    }
  }
  if (patch.pillAll !== undefined) next.pillAll = !!patch.pillAll;
  if (patch.portee !== undefined) {
    if (!SCOPES.includes(patch.portee)) return { ok: false, code: 'unknown_scope', message: t('settings.errScope', { value: String(patch.portee) }) };
    next.portee = patch.portee;
  }
  if (patch.ecoute !== undefined) next.ecoute = !!patch.ecoute;
  if (patch.fps !== undefined) {
    const f = Number(patch.fps);
    if (!FPS.includes(f)) return { ok: false, code: 'unknown_fps', message: t('settings.errFps', { value: String(patch.fps) }) };
    next.fps = f;
  }
  if (patch.lang !== undefined) {
    if (!LANG_CHOICES.includes(patch.lang)) return { ok: false, code: 'unknown_language', message: t('settings.errLang', { value: String(patch.lang) }) };
    next.lang = patch.lang;
  }
  if (patch.mode !== undefined) {
    if (!MODES.includes(patch.mode)) return { ok: false, code: 'unknown_mode', message: t('task.unknownMode', { mode: String(patch.mode) }) };
    next.mode = patch.mode;
  }
  if (patch.spendAlert !== undefined) {
    const n = Number(patch.spendAlert);
    if (!Number.isInteger(n) || (n !== 0 && (n < SPEND_MIN || n > SPEND_MAX))) return { ok: false, code: 'spend_invalid', message: t('settings.errSpend', { min: SPEND_MIN, max: SPEND_MAX }) };
    next.spendAlert = n;
  }
  if (patch.welcomed !== undefined) next.welcomed = patch.welcomed === true;
  if (patch.anticipate !== undefined) next.anticipate = anticipateSettings({ anticipate: { ...(next.anticipate ?? {}), ...(patch.anticipate ?? {}) } });
  if (patch.judge !== undefined) {
    const j = patch.judge;
    if (!j || typeof j !== 'object' || (j.slot !== undefined && j.slot !== '' && !isSlot(j.slot)) || (j.model !== undefined && (typeof j.model !== 'string' || j.model.length > 120))) {
      return { ok: false, code: 'judge_invalid', message: t('settings.errJudge') };
    }
    next.judge = normalizeJudge({ ...next.judge, ...j });
  }
  if (patch.maxTurns !== undefined) {
    const n = Number(patch.maxTurns);
    if (!Number.isInteger(n) || n < TURNS_MIN || n > TURNS_MAX) return { ok: false, code: 'turns_invalid', message: t('settings.errTurns', { min: TURNS_MIN, max: TURNS_MAX }) };
    next.maxTurns = n;
  }
  if (patch.guards !== undefined) {
    if (!patch.guards || typeof patch.guards !== 'object' || Object.entries(patch.guards).some(([k, v]) => !GUARD_NAMES.includes(k) || typeof v !== 'boolean')) {
      return { ok: false, code: 'guards_invalid', message: t('settings.errGuards') };
    }
    next.guards = { ...next.guards, ...patch.guards };
  }
  if (patch.image !== undefined) {
    if (!IMAGE_SIZES.includes(patch.image)) return { ok: false, code: 'unknown_image_size', message: t('settings.errImageSize', { value: String(patch.image) }) };
    next.image = patch.image;
  }
  if (patch.blocked !== undefined) {
    const raw = Array.isArray(patch.blocked) ? patch.blocked : String(patch.blocked).split(/[\n,]+/);
    const lines = raw.map((x) => String(x).trim()).filter(Boolean);
    const bad = lines.filter((x) => !normalizeHost(x));
    if (bad.length) return { ok: false, code: 'site_invalid', message: t('settings.errSite', { site: bad[0] }) };
    if (lines.length > BLOCKED_MAX) return { ok: false, code: 'list_too_long', message: t('settings.errListTooLong', { max: BLOCKED_MAX }) };
    next.blocked = [...new Set(lines.map(normalizeHost))];
  }
  await forgetMovedKeys(settings, next);
  settings = next;
  setLang(settings.lang);
  await chrome.storage.local.set({ settings });
  setGuards(settings.guards);
  await publish();
  return { ok: true };
}

// What goes to whom, with the given settings. null for the demo (nothing is sent).
export function recipient(s) {
  const p = s.provider;
  if (p === 'demo') return null;
  const cfg = s[p];
  let origin = null;
  try { origin = new URL(cfg.baseUrl).origin; } catch { /* missing address */ }
  const images = !s.__judge && (p === 'anthropic' || cfg.images);
  // Lot 8: the security judge receives less than the brain, and its consent says so.
  const whatIn = s.__judge ? (lang) => [
    t('settings.whatRequests', null, lang),
    t('settings.whatActionLine', null, lang),
    t('settings.whatElementName', null, lang),
    t('settings.whatSites', null, lang),
  ] : (lang) => [
    t('settings.whatRequest', null, lang),
    t('settings.whatPageTitle', null, lang),
    t('settings.whatPageText', null, lang),
    ...(images ? [t('settings.whatPageImage', null, lang)] : []),
    t('settings.whatSteps', null, lang),
  ];
  const what = whatIn();
  return { provider: p, label: providerLabel(s, p), origin, model: cfg.model, images, what, whatId: consentId(whatIn), slot: brainSlot(s, p), ...(s.__judge ? { kind: 'juge' } : {}) };
}

// Review S3: a key belongs to the address it was given for. Custom services are keyed by
// their address (lib/services.js); the fixed services' address only moves on the bench, and
// then their key is forgotten.
const originOrEmpty = (u) => { try { return new URL(u).origin; } catch { return ''; } };
async function forgetMovedKeys(before, after) {
  for (const [slot, addr] of Object.entries(FIXED_ADDR)) {
    if (originOrEmpty(addr(before)) !== originOrEmpty(addr(after))) await forgetKey(slot).catch(() => {});
  }
}


// Settings › My data (Dec 19 2026). resetSettings: the settings a new installation gets
// (guardrails included); keys, consents, notes, routines and history stay. eraseAll:
// everything Mokal keeps on this computer is removed, and Mokal starts as if new.
export async function resetSettings() {
  await load();
  const before = settings;
  const lang = settings.lang;
  await chrome.storage.local.remove('settings');
  settings = null;
  await load();
  settings.welcomed = true;
  settings.lang = lang;
  await forgetMovedKeys(before, settings);
  if (settings.provider !== 'demo' && (await keyState(brainSlot(settings))) === 'absente') {
    for (const p of ['anthropic', 'chatgpt', 'deepseek']) if ((await keyState(brainSlot(settings, p))) !== 'absente') { settings.provider = p; break; }
  }
  await chrome.storage.local.set({ settings });
  setGuards(settings.guards);
  setLang(settings.lang);
  await publish();
  return { ok: true };
}
const dropDb = (name) => new Promise((resolve) => {
  try { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => resolve(); } catch { resolve(); }
});
export async function eraseAll() {
  await chrome.storage.local.clear();
  await chrome.storage.session.clear();
  await dropDb('mokal-keys');
  await dropDb('mokal-files');
  resetKeys(); // review I2
  settings = null;
  consents = null;
  driveConsent = null;
  await load();
  await publish();
  return { ok: true };
}

// Name of a brain service as shown: the other service carries the name you gave it.
export function providerLabel(s, p = s.provider) {
  if (p === 'openai') {
    let host = '';
    try { host = new URL(s.openai.baseUrl).host; } catch { /* no address */ }
    return s.openai.name || host || PROVIDERS.openai.label;
  }
  return PROVIDERS[p]?.label ?? p;
}

// The consent id is the list in French, whatever the interface language: a
// consent stays valid when the language changes.
const consentId = (whatIn) => whatIn('fr').join('|');

// Where your voice goes (phase 7). null if transcription is not set up.
export function voiceRecipient(s) {
  const v = s.voice;
  if (v.stt === 'navigateur') {
    return {
      kind: 'voix', provider: 'navigateur', label: STT.navigateur, origin: BROWSER_STT, model: null,
      what: [
        t('settings.whatVoiceBrowser'),
      ],
      whatId: 'voix-navigateur',
    };
  }
  let origin = null;
  try { origin = new URL(v.baseUrl).origin; } catch { /* missing address */ }
  const whatIn = (lang) => [t('settings.whatVoice', null, lang), t('settings.whatVoiceLang', { lang: v.lang }, lang)];
  const what = whatIn();
  return { kind: 'voix', provider: 'openai', label: STT.openai, origin, model: v.model, what, whatId: consentId(whatIn), slot: sttSlot(s) };
}

// Where your voice goes in Live (phase 8): continuously, as long as the session is open.
export function liveRecipient(s) {
  const svc = liveService(s);
  let origin = null;
  try { origin = new URL(svc.baseUrl).origin; } catch { /* missing address */ }
  const vision = svc.provider === 'gemini' && svc.vision;
  const whatIn = (lang) => [
    t('settings.whatLiveVoice', null, lang),
    t('settings.whatLiveResults', null, lang),
    ...(vision ? [t('settings.whatLiveVision', null, lang)] : []),
  ];
  const what = whatIn();
  return { kind: 'live', provider: svc.provider, label: `${LIVE_LABELS[svc.provider]} (Live)`, origin, model: svc.model, what, whatId: consentId(whatIn), slot: liveSlot(s) };
}

export async function hasConsent(rec) {
  await load();
  if (!guard('accordsEnvoi')) return true; // guard off: consents granted automatically
  if (!rec?.origin) return false;
  // Dec 21 2026 (your rule): the key you saved for a service is your consent to send to it, as
  // that key serves nothing else; a service on this computer needs none. A service without a key
  // that sends elsewhere (Chrome's dictation goes to Google) still asks.
  if (rec.slot && (await keyState(rec.slot)) !== 'absente') return true;
  let host = '';
  try { host = new URL(rec.origin).hostname; } catch { /* not an address */ }
  if (isLoopback(host)) return true;
  return consents[consentKey(rec.kind, rec.origin)]?.whatId === rec.whatId;
}

// Lot 8: the judge's consent. rec is computed by the worker from the current settings
// (lib/task/judging.js judgeService); it covers exactly what the person was shown.
export async function giveJudgeConsent(rec) {
  await load();
  if (!rec?.origin || rec.kind !== 'juge' || !rec.whatId) return { ok: false, code: 'consent_stale', message: t('settings.errConsentStale') };
  consents = { ...consents, [consentKey('juge', rec.origin)]: { at: Date.now(), whatId: rec.whatId } };
  await chrome.storage.local.set({ consents });
  await publish();
  return { ok: true };
}

export async function giveConsent(origin, whatId, kind) {
  await load();
  const rec = kind === 'voix' ? voiceRecipient(settings) : kind === 'live' ? liveRecipient(settings) : recipient(settings);
  // Consent covers what the person saw: it must match the current settings.
  if (!rec || rec.origin !== origin || rec.whatId !== whatId) {
    return { ok: false, code: 'consent_stale', message: t('settings.errConsentStale') };
  }
  consents = { ...consents, [consentKey(kind, origin)]: { at: Date.now(), whatId } };
  await chrome.storage.local.set({ consents });
  await publish();
  return { ok: true };
}

// key: as given by the Settings list (the origin alone = the model's consent).
export async function revokeConsent(key) {
  await load();
  const { [key]: _, ...rest } = consents;
  consents = rest;
  await chrome.storage.local.set({ consents });
  await publish();
  return { ok: true };
}

// --- Consent for Drive ---------------------------------
//
// Drive attaches Chrome's debugger: a banner appears in every
// window, and the debugger gives access to the whole page, whatever the site.
// Consent is given once, in the panel (a gesture by the person), and can be withdrawn
// at any time. Without it, Drive is refused.

// Dictionary keys: displayed with t().
export const DRIVE_TERMS = [
  'settings.driveTermBanner',
  'settings.driveTermTrusted',
  'settings.driveTermAttached',
  'settings.driveTermBarrier',
];

export async function hasDriveConsent() {
  await load();
  return !guard('accordDrive') || !!driveConsent;
}

export async function giveDriveConsent() {
  await load();
  if (!driveAvailable()) return { ok: false, code: 'drive_missing', message: t('settings.errDriveMissing') };
  driveConsent = { at: Date.now() };
  driveNo = false;
  await chrome.storage.local.set({ driveConsent, driveDeclined: false });
  await publish();
  return { ok: true };
}

export async function revokeDriveConsent() {
  await load();
  driveConsent = null;
  driveNo = false; // withdrawn: the next task asks again
  await chrome.storage.local.remove(['driveConsent', 'driveDeclined']);
  await publish();
  return { ok: true };
}

// M1 (Dec 20 2026): Drive is asked once; declined, tasks start in Guide without asking again.
export async function declineDrive() {
  await load();
  driveNo = true;
  await chrome.storage.local.set({ driveDeclined: true });
  await publish();
  return { ok: true };
}

export async function driveDeclined() {
  await load();
  return driveNo;
}

const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
const useState = async (slot, optional) => (!slot || optional || (await keyState(slot)) !== 'absente' ? 'pret' : 'a_choisir');

// Panel view: settings, key status (never their value), consents.
export async function publicView() {
  await load();
  const rec = recipient(settings);
  // The service of the brain, of the dictation's and OpenAI Live's addresses, and of the
  // compatible brain service's address (whichever is chosen now).
  const slotOf = {
    brain: brainSlot(settings), stt: slotForAddress(settings, settings.voice.baseUrl),
    live: slotForAddress(settings, settings.live.baseUrl), custom: customSlot(settings.openai.baseUrl),
  };
  const slots = [...new Set([...FIXED, ...(await keySlots()), ...Object.values(slotOf).filter(Boolean)])];
  return {
    settings: structuredClone(settings),
    providers: Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, v.label])),
    efforts: EFFORTS,
    deepseekEfforts: DEEPSEEK_EFFORTS,
    // One key per service (lot 2): the state of each service's key, and the service of each use.
    keys: Object.fromEntries(await Promise.all(slots.map(async (k) => [k, await keyState(k)]))),
    slotOf,
    services: await Promise.all((await keySlots()).map(async (slot) => ({ slot, label: slotLabel(settings, slot), state: await keyState(slot) }))),
    // Each use: ready, or "to choose" when its service has no key any more (lot 2).
    uses: {
      brain: await useState(brainSlot(settings), settings.provider === 'demo' || (settings.provider === 'openai' && isLoopback(hostOf(settings.openai.baseUrl)))),
      stt: await useState(sttSlot(settings), false),
      live: await useState(liveSlot(settings), false),
    },
    recipient: rec,
    consented: rec ? await hasConsent(rec) : true,
    consents: Object.keys(consents).map((key) => ({ key, ...splitConsentKey(key) })),
    voice: { stt: { ...STT }, replies: { ...REPLIES }, recipient: voiceRecipient(settings), consented: await hasConsent(voiceRecipient(settings)) },
    live: { voices: LIVE_VOICES, providers: LIVE_PROVIDERS.map((k) => [k, LIVE_LABELS[k]]), spentToday: await spentToday(), recipient: liveRecipient(settings), consented: await hasConsent(liveRecipient(settings)) },
    drive: { available: driveAvailable(), consented: !guard('accordDrive') || !!driveConsent, declined: driveNo, terms: DRIVE_TERMS.map((k) => t(k)) },
    guards: Object.entries(currentGuards()).map(([k, on]) => ({ id: k, label: GUARD_LABELS[k] ? t(GUARD_LABELS[k]) : k, on })),
    turns: { min: TURNS_MIN, max: TURNS_MAX },
  };
}

export async function publish() {
  const view = await publicView();
  for (const fn of listeners) {
    try { fn(view); } catch { /* panel closed */ }
  }
}

// Estimated Live spend of the day (Gemini and Fish, billed by the minute), kept in
// chrome.storage.local: { day: 'YYYY-MM-DD', usd }. lib/live.js adds to it.
// The local day (review I1: in UTC the counter restarted at 1 or 2 a.m. in France).
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export async function spentToday() {
  const { liveSpend } = await chrome.storage.local.get('liveSpend');
  return liveSpend?.day === today() ? liveSpend.usd : 0;
}
export async function addSpend(usd) {
  if (!(usd > 0)) return spentToday();
  const total = (await spentToday()) + usd;
  await chrome.storage.local.set({ liveSpend: { day: today(), usd: total } });
  return total;
}
