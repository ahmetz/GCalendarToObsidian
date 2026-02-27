// GCalendar to Obsidian - popup.js
// Handles saving and loading settings via chrome.storage.sync.

const form = document.getElementById('settings-form');
const vaultInput = document.getElementById('vault-name');
const folderInput = document.getElementById('folder');
const status = document.getElementById('status');

// Load saved settings on open
chrome.storage.sync.get({ vaultName: '', folder: 'Meetings' }, settings => {
  vaultInput.value = settings.vaultName;
  folderInput.value = settings.folder;
});

form.addEventListener('submit', e => {
  e.preventDefault();

  const vaultName = vaultInput.value.trim();
  const folder = folderInput.value.trim() || 'Meetings';

  if (!vaultName) {
    status.style.color = '#c00';
    status.textContent = 'Vault name is required.';
    return;
  }

  chrome.storage.sync.set({ vaultName, folder }, () => {
    status.style.color = '#1a7f37';
    status.textContent = 'Settings saved!';
    setTimeout(() => (status.textContent = ''), 2000);
  });
});
