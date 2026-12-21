// All en texts, assembled from the area files (see lib/i18n.js).
import worker from './en/worker.js';
import panel from './en/panel.js';
import settings from './en/settings.js';
import task from './en/task.js';
import page from './en/page.js';
import voice from './en/voice.js';
import prompt from './en/prompt.js';
import attach from './en/attach.js';

export default Object.freeze({ ...worker, ...panel, ...settings, ...task, ...page, ...voice, ...prompt, ...attach });
