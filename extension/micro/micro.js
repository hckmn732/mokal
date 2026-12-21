// Microphone permission page: neither the side panel nor
// the offscreen document can show Chrome's prompt. The consent given
// here, at the extension's origin, applies to them.

import { t, setLang, onLangChange, applyDom } from '../lib/i18n.js';

const $ = (id) => document.getElementById(id);
let shown = null; // last message: [key, params, ok], shown again on a language change

async function state() {
  try {
    return (await navigator.permissions.query({ name: 'microphone' })).state;
  } catch {
    return 'prompt';
  }
}

function show(key, params, ok) {
  shown = [key, params, ok];
  $('result').textContent = t(key, params);
  $('result').className = ok ? 'info' : 'error';
}

async function ask() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop()); // nothing is listened to here
    show('panel.microGranted', null, true);
  } catch (e) {
    if (e.name === 'NotAllowedError') {
      show('panel.microDenied', null, false);
    } else if (e.name === 'NotFoundError') {
      show('panel.microNotFound', null, false);
    } else {
      show('panel.microFailed', { name: e.name, message: e.message }, false);
    }
  }
}

// Interface language (setting "lang"), and again on every change.
onLangChange(() => { applyDom(); if (shown) show(...shown); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) setLang(changes.settings.newValue?.lang ?? 'auto');
});
try { setLang((await chrome.storage.local.get('settings')).settings?.lang ?? 'auto'); } catch { /* keep Chrome's language */ }
applyDom();

$('ask').addEventListener('click', ask);
if ((await state()) === 'granted') show('panel.microAlready', null, true);
