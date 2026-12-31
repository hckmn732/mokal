// Bench only (build.mjs, mic: true): a microphone the test speaks into, and Chrome's recognition
// fed by the same speech. Loaded in the offscreen document before its own code.
{
  const mic = globalThis.benchMic = { deny: false, tracks: [], recoFinal: 'auto' };
  let ctx = null;
  let gain = null;
  const LEVEL = 0.3;
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (want) => {
    if (want?.video || want?.audio?.mandatory) return real(want); // the tab's picture or sound, not the microphone
    if (mic.deny) throw new DOMException('refusé (test)', 'NotAllowedError');
    ctx ??= new AudioContext({ sampleRate: 48000 });
    await ctx.resume();
    const tone = new OscillatorNode(ctx, { type: 'sawtooth', frequency: 150 });
    gain = new GainNode(ctx, { gain: 0 });
    const out = new MediaStreamAudioDestinationNode(ctx, { channelCount: 1 });
    tone.connect(gain).connect(out);
    tone.start();
    (mic.nodes ??= []).push(tone, gain, out); // kept: collected, they would go silent
    mic.tracks.push(...out.stream.getTracks());
    return out.stream;
  };
  mic.open = () => mic.tracks.some((x) => x.readyState === 'live');

  // pattern: speech in ms, or silence when negative. text: what Chrome's recognition hears.
  mic.speak = async (pattern, text = '') => {
    let at = ctx.currentTime + 0.02;
    const spoken = pattern.filter((x) => x > 0).reduce((n, x) => n + x, 0);
    for (const ms of pattern) {
      gain.gain.setValueAtTime(ms > 0 ? LEVEL : 0, at);
      at += Math.abs(ms) / 1000;
    }
    gain.gain.setValueAtTime(0, at);
    const words = text.split(' ').filter(Boolean);
    const from = performance.now();
    while (ctx.currentTime < at) {
      await new Promise((r) => setTimeout(r, 40));
      const n = Math.min(words.length, Math.floor((performance.now() - from) / 170));
      if (n) reco?.hear(words.slice(0, n).join(' '));
    }
    if (words.length) reco?.hear(text);
    if (mic.recoFinal === 'auto') setTimeout(() => reco?.settle(), 400);
    return spoken;
  };

  let reco = null;
  globalThis.webkitSpeechRecognition = globalThis.SpeechRecognition = class {
    #done = [];
    #now = '';
    start() { reco = this; }
    #tell(isFinal) {
      const results = [...this.#done.map((x) => ({ isFinal: true, 0: { transcript: x } })), { isFinal, 0: { transcript: this.#now } }];
      this.onresult?.({ resultIndex: this.#done.length, results });
    }
    hear(text) { if (text !== this.#now) { this.#now = text; this.#tell(false); } }
    settle() { if (!this.#now) return; this.#tell(true); this.#done.push(this.#now); this.#now = ''; }
    stop() { this.settle(); if (reco === this) reco = null; setTimeout(() => this.onend?.(), 0); }
    abort() { this.#now = ''; this.stop(); }
  };
}
