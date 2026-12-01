// Einstellungen laden & speichern
function getSavedColumns() {
  const val = parseInt(localStorage.getItem(STORAGE_KEY_COLS), 10);
  return [1, 2, 3, 4].includes(val) ? val : 2;
}

function applySavedColumnSetting() {
  const cols = getSavedColumns();
  const grid = document.getElementById('channel-grid');
  grid.classList.remove('cols-1', 'cols-2', 'cols-3', 'cols-4');
  grid.classList.add(`cols-${cols}`);

  document.querySelectorAll('.col-opt-btn').forEach((btn) => {
    btn.classList.toggle('active', parseInt(btn.dataset.cols, 10) === cols);
  });
}

function getSavedQuality() {
  const quality = localStorage.getItem(STORAGE_KEY_QUALITY);
  return ['auto', '2160', '1080', '720', '480', '360'].includes(quality) ? quality : 'auto';
}

function applySavedQualitySetting() {
  const quality = getSavedQuality();
  document.querySelectorAll('.quality-opt-btn').forEach((btn) => {
    const active = btn.dataset.quality === quality;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

function getSavedFontScale() {
  const scale = parseFloat(localStorage.getItem(STORAGE_KEY_FONT_SCALE));
  return [0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5].includes(scale) ? scale : 1;
}

function applySavedFontScaleSetting() {
  const scale = getSavedFontScale();
  document.querySelectorAll('#content .view').forEach((view) => {
    view.style.zoom = String(scale);
  });
  document.querySelectorAll('.font-scale-opt-btn').forEach((btn) => {
    const active = parseFloat(btn.dataset.scale) === scale;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

function getSavedOrder() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY_ORDER)) || [];
  } catch (e) {
    return [];
  }
}

function getHiddenChannels() {
  try {
    return new Set(JSON.parse(localStorage.getItem(STORAGE_KEY_HIDDEN)) || []);
  } catch (e) {
    return new Set();
  }
}

function getOrderedChannels() {
  const savedOrder = getSavedOrder();
  if (savedOrder.length === 0) return [...allChannels];

  const map = new Map(allChannels.map((c) => [c.id, c]));
  const result = [];
  savedOrder.forEach((id) => {
    if (map.has(id)) {
      result.push(map.get(id));
      map.delete(id);
    }
  });
  map.forEach((c) => result.push(c));
  return result;
}

// Einstellungen-UI
function setupSettingsUI() {
  document.querySelectorAll('.col-opt-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cols = parseInt(btn.dataset.cols, 10);
      localStorage.setItem(STORAGE_KEY_COLS, String(cols));
      applySavedColumnSetting();
    });
  });

  document.querySelectorAll('.quality-opt-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      localStorage.setItem(STORAGE_KEY_QUALITY, btn.dataset.quality);
      applySavedQualitySetting();
    });
  });

  document.querySelectorAll('.font-scale-opt-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      localStorage.setItem(STORAGE_KEY_FONT_SCALE, btn.dataset.scale);
      applySavedFontScaleSetting();
    });
  });

  document.getElementById('clear-mediathek-history-settings-btn')
    .addEventListener('click', clearMediathekHistory);

  const resetBtn = document.getElementById('reset-settings-btn');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      openResetSettingsDialog();
    });
  } 

  document.getElementById('reset-settings-cancel').addEventListener('click', closeResetSettingsDialog);
  document.getElementById('reset-settings-confirm').addEventListener('click', () => {
    localStorage.removeItem(STORAGE_KEY_COLS);
    localStorage.removeItem(STORAGE_KEY_ORDER);
    localStorage.removeItem(STORAGE_KEY_HIDDEN);
    localStorage.removeItem(STORAGE_KEY_QUALITY);
    localStorage.removeItem(STORAGE_KEY_FONT_SCALE);
    applySavedColumnSetting();
    applySavedQualitySetting();
    applySavedFontScaleSetting();
    renderChannelGrid();
    renderChannelOrderSettings();
    closeResetSettingsDialog();
    updateFocusables();
  });
}

function openResetSettingsDialog() {
  document.getElementById('reset-settings-dialog').classList.remove('hidden');
  document.getElementById('reset-settings-cancel').focus();
}

function closeResetSettingsDialog() {
  document.getElementById('reset-settings-dialog').classList.add('hidden');
  document.getElementById('reset-settings-btn').focus();
}

function renderChannelOrderSettings(focusSelector = null) {
  const list = document.getElementById('channel-order-list');
  if (!list) return;

  const ordered = getOrderedChannels();
  const hiddenSet = getHiddenChannels();
  list.innerHTML = '';

  ordered.forEach((channel, idx) => {
    const isHidden = hiddenSet.has(channel.id);
    const row = document.createElement('div');
    row.className = `order-row${isHidden ? ' is-hidden' : ''}`;
    row.style.borderLeft = `10px solid ${channel.color || '#303f9f'}`;

    const info = document.createElement('div');
    info.className = 'order-row-info';

    const indexEl = document.createElement('span');
    indexEl.className = 'order-row-index';
    indexEl.textContent = `${idx + 1}.`;

    const logo = createChannelLogo(channel);
    logo.classList.add('order-row-logo-box');

    const nameEl = document.createElement('span');
    nameEl.className = 'order-row-channel-name';
    nameEl.textContent = channel.name;

    info.appendChild(indexEl);
    info.appendChild(logo);
    info.appendChild(nameEl);

    const actions = document.createElement('div');
    actions.className = 'order-row-actions';

    const upBtn = document.createElement('button');
    upBtn.className = 'order-btn focusable';
    upBtn.dataset.action = `up-${channel.id}`;
    upBtn.textContent = '▲';
    upBtn.addEventListener('click', () => moveChannel(idx, -1, `up-${channel.id}`));

    const downBtn = document.createElement('button');
    downBtn.className = 'order-btn focusable';
    downBtn.dataset.action = `down-${channel.id}`;
    downBtn.textContent = '▼';
    downBtn.addEventListener('click', () => moveChannel(idx, 1, `down-${channel.id}`));

    const visBtn = document.createElement('button');
    visBtn.className = `order-btn toggle-vis focusable ${isHidden ? 'hidden-state' : 'visible'}`;
    visBtn.dataset.action = `vis-${channel.id}`;
    visBtn.textContent = isHidden ? 'Ausgeblendet' : 'Sichtbar';
    visBtn.addEventListener('click', () => toggleChannelVisibility(channel.id, `vis-${channel.id}`));

    actions.appendChild(upBtn);
    actions.appendChild(downBtn);
    actions.appendChild(visBtn);

    row.appendChild(info);
    row.appendChild(actions);
    list.appendChild(row);
  });

  if (focusSelector) {
    const target = list.querySelector(`[data-action="${focusSelector}"]`);
    if (target) target.focus();
  }
}

function moveChannel(index, delta, focusAction) {
  const ordered = getOrderedChannels();
  const newIndex = index + delta;
  if (newIndex < 0 || newIndex >= ordered.length) return;

  const [moved] = ordered.splice(index, 1);
  ordered.splice(newIndex, 0, moved);
  localStorage.setItem(STORAGE_KEY_ORDER, JSON.stringify(ordered.map((c) => c.id)));

  renderChannelGrid();
  renderChannelOrderSettings(focusAction);
}

function toggleChannelVisibility(channelId, focusAction) {
  const hiddenSet = getHiddenChannels();
  if (hiddenSet.has(channelId)) {
    hiddenSet.delete(channelId);
  } else {
    hiddenSet.add(channelId);
  }
  localStorage.setItem(STORAGE_KEY_HIDDEN, JSON.stringify(Array.from(hiddenSet)));

  renderChannelGrid();
  renderChannelOrderSettings(focusAction);
}
