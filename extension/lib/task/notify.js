// Lot 2 (Q8, R8): a pause that waits for you while you are not looking at the task's
// tab goes out as a system notification; a click on it brings you to that tab. The
// icon carries a dot while a task runs (it may run in a tab you are not looking at).
import { watch, getState } from './core.js';
import { allGuardsOff } from '../guards.js';
import { t } from '../i18n.js';

const ID = 'mokal-pause';
let notified = null; // "taskId:pauseCode" already notified
let lastBadge = null;

function badge(s) {
  const running = s.task?.status === 'en_cours' || s.task?.status === 'en_pause';
  const text = running ? '●' : allGuardsOff() ? 'OFF' : '';
  const color = running ? (s.task.status === 'en_pause' ? '#B26A00' : '#0B6E99') : '#C62828';
  if (`${text}${color}` === lastBadge) return;
  lastBadge = `${text}${color}`;
  chrome.action.setBadgeBackgroundColor({ color }).catch(() => {});
  chrome.action.setBadgeText({ text }).catch(() => {});
}
export const refreshBadge = () => badge(getState());

async function notify(s) {
  const task = s.task;
  const key = task?.status === 'en_pause' ? `${task.id}:${task.pause?.code}` : null;
  if (key === notified) return;
  notified = key;
  chrome.notifications.clear(ID).catch(() => {});
  if (!key || task.target?.tabId == null) return;
  const tab = await chrome.tabs.get(task.target.tabId).catch(() => null);
  const win = tab ? await chrome.windows.get(tab.windowId).catch(() => null) : null;
  if (tab?.active && win?.focused) return; // you are looking at it: the panel and the page say it
  chrome.notifications.create(ID, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
    title: t('worker.notifyPauseTitle'),
    message: `${task.pause?.message ?? ''}`.slice(0, 300),
    contextMessage: (task.target.title || '').slice(0, 80),
    priority: 2,
    requireInteraction: true,
  }).catch(() => {});
}

export function startNotify() {
  watch((s) => { badge(s); if (chrome.notifications) notify(s).catch(() => {}); });
  chrome.notifications?.onClicked.addListener((id) => {
    if (id !== ID) return;
    chrome.notifications.clear(ID).catch(() => {});
    const tabId = getState().task?.target?.tabId;
    if (tabId == null) return;
    chrome.tabs.update(tabId, { active: true }).then((tab) => {
      if (tab?.windowId != null) chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    }, () => {});
  });
}
