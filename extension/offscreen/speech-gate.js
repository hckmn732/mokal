// When a sentence starts and ends, from the loudness of the microphone (Dec 30 2026).
//  - open: `openMs` of speech, with no silence of GAP_MS in between (a click or a knock is shorter);
//  - end:  `silenceMs` of silence after it.
const GAP_MS = 300;

export function speechGate({ level, openMs, silenceMs }) {
  let open = false;
  let speech = 0; // ms of speech heard towards opening
  let last = -Infinity; // last moment of speech
  return {
    get open() { return open; },
    get lastSpeech() { return last; },
    push(loudness, ms, now) {
      if (loudness > level) {
        if (!open && now - last > GAP_MS) speech = 0;
        speech += ms;
        last = now;
        if (!open && speech >= openMs) { open = true; return 'open'; }
        return null;
      }
      if (open && now - last >= silenceMs) { open = false; speech = 0; return 'end'; }
      return null;
    },
    // The sentence was ended from elsewhere (Enter): what follows is a new one.
    close() { open = false; speech = 0; },
  };
}
