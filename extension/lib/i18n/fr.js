// All fr texts, assembled from the area files (see lib/i18n.js).
import worker from './fr/worker.js';
import panel from './fr/panel.js';
import settings from './fr/settings.js';
import task from './fr/task.js';
import page from './fr/page.js';
import voice from './fr/voice.js';
import prompt from './fr/prompt.js';
import attach from './fr/attach.js';

export default Object.freeze({ ...worker, ...panel, ...settings, ...task, ...page, ...voice, ...prompt, ...attach });
