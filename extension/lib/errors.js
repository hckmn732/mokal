// Every impossibility carries a stable code and a clear sentence, shown and spoken
// (lesson from the first trial on Windows). Never a silent failure.

export class MokalError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'MokalError';
    this.code = code;
    this.details = details;
  }

  toJSON() {
    return { ok: false, code: this.code, message: this.message, ...this.details };
  }
}

// A promise that does not answer in time becomes a named error.
// onTimeout is used to cancel what is still running (detach the debugger…).
export async function withDeadline(promise, ms, code, message, onTimeout) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new MokalError(code, message, { delaiMs: ms })), ms);
  });
  try {
    return await Promise.race([promise, deadline]);
  } catch (e) {
    if (e instanceof MokalError && e.code === code && onTimeout) await onTimeout();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
