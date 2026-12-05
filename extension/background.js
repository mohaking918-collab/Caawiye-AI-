/* =========================================================================
   Caawiye AI — Background Service Worker (background.js)
   Manages Side Panel behavior and Right-Click Context Menus.
   ========================================================================= */

const MENU_ITEMS = [
  { id: 'caawiye-root', title: 'Caawiye AI', contexts: ['selection'] },
  { id: 'caawiye-explain', parentId: 'caawiye-root', title: 'Sharax qoraalkan', contexts: ['selection'] },
  { id: 'caawiye-translate', parentId: 'caawiye-root', title: 'Turjun Af-Soomaali', contexts: ['selection'] },
  { id: 'caawiye-summarize', parentId: 'caawiye-root', title: 'Soo koob', contexts: ['selection'] },
  { id: 'caawiye-quiz', parentId: 'caawiye-root', title: 'Imtixaan ka samee (Quiz)', contexts: ['selection'] },
];

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    for (const item of MENU_ITEMS) {
      chrome.contextMenus.create(item);
    }
  });
});

chrome.sidePanel.setPanelBehavior({
  openPanelOnActionClick: true,
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!info.selectionText || !tab?.windowId) return;

  const actionMap = {
    'caawiye-explain': 'explain',
    'caawiye-translate': 'translate',
    'caawiye-summarize': 'summarize',
    'caawiye-quiz': 'quiz',
  };

  const action = actionMap[info.menuItemId];
  if (!action) return;

  const pendingTask = {
    action,
    selectionText: info.selectionText.slice(0, 12000),
    pageTitle: tab.title || '',
    pageUrl: tab.url || '',
    timestamp: Date.now(),
  };

  await chrome.storage.local.set({ caawiyePendingTask: pendingTask });

  try {
    await chrome.sidePanel.open({ windowId: tab.windowId });
  } catch (err) {
    console.warn('Could not open side panel:', err.message);
  }

  // Notify side panel if it is already open
  chrome.runtime.sendMessage({ type: 'pendingTask', task: pendingTask }).catch(() => {});
});
