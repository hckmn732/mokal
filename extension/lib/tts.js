// Spoken answers: chrome.tts, LOCAL voices only.
//
// Measured in phase 0: Chrome first lists remote Google voices (the text
// would go to Google); Windows voices only arrive about 2 s after
// startup. So we wait for the list, keep only remote: false, and with no local
// voice for the language, we display instead of speaking, and say so.
// "I'm speaking" is only true between the synthesis start and end events.

import { plainText } from './markdown.js';

const WAIT_VOICES_MS = 3000;
let cache = null;
let speaking = 0; // utterances started and not yet finished
let queued = 0; // utterances sent and not yet finished
const listeners = new Set();
export const onSpeaking = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = () => { for (const fn of listeners) { try { fn(speaking > 0); } catch { /* ignored */ } } };

const getVoices = () => new Promise((r) => chrome.tts.getVoices((v) => r(v ?? [])));

export async function localVoices() {
  if (cache?.length) return cache;
  const t0 = Date.now();
  let local = [];
  while (Date.now() - t0 < WAIT_VOICES_MS) {
    local = (await getVoices()).filter((v) => v.remote === false && v.voiceName);
    if (local.length) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  cache = local.map((v) => ({ name: v.voiceName, lang: v.lang ?? '' }));
  return cache;
}

// The voice to use: the chosen one (if it is local), otherwise the first
// local voice for the language. null: none, nothing will be sent to a remote voice.
export async function pickVoice({ voiceName, lang }) {
  const voices = await localVoices();
  if (voiceName) {
    const v = voices.find((x) => x.name === voiceName);
    if (v) return v;
  }
  const want = String(lang).toLowerCase().split('-')[0];
  return voices.find((x) => x.lang.toLowerCase().split('-')[0] === want) ?? null;
}

export function speak(text, voice) {
  queued++;
  const done = () => {
    queued = Math.max(0, queued - 1);
    speaking = Math.max(0, speaking - 1);
    emit();
  };
  chrome.tts.speak(plainText(text).slice(0, 1000), {
    voiceName: voice.name,
    lang: voice.lang || undefined,
    enqueue: true,
    volume: globalThis.__mokalTtsVolume ?? 1, // tests speak at zero volume
    onEvent: (e) => {
      if (e.type === 'start') { speaking++; emit(); }
      if (['end', 'interrupted', 'cancelled', 'error'].includes(e.type)) done();
    },
  });
}

// Immediate stop: stop() also empties the queue (docs).
export function stop() {
  chrome.tts.stop();
  if (speaking || queued) {
    speaking = 0;
    queued = 0;
    emit();
  }
}

