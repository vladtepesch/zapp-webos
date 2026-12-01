// const CHANNEL_INFOS = imported from './res/data/channels.js' via <script> in index.html

const ZAPP_EPG_BASE_URL = 'https://' + 'api.zapp.mediathekview.de/v1/shows/';
const MEDIATHEK_API_URL = 'https://' + 'mediathekviewweb.de/api/query';

const ZAPP_CHANNEL_URL_LIST = 'https://' + 'api.zapp.mediathekview.de/v1/channelInfoList';


const STORAGE_KEY_COLS = 'zapp_webos_columns';
const STORAGE_KEY_ORDER = 'zapp_webos_channel_order';
const STORAGE_KEY_HIDDEN = 'zapp_webos_hidden_channels';
const STORAGE_KEY_QUALITY = 'zapp_webos_default_quality';
const STORAGE_KEY_FONT_SCALE = 'zapp_webos_font_scale';
const STORAGE_KEY_SUBTITLES = 'zapp_webos_subtitles_enabled';


let allChannels = [];
let epgCache = {};
let channelEpgRefreshTimers = new Map();
let hls = null;
let hudTimeout = null;
let epgRefreshTimer = null;
let channelScrollAnimationFrame = null;
let isCurrentStreamLive = false;
let activeChannelId = null;
let activeChannelName = '';
let fixedRewindWindow = 0;
let seekHoldStartTime = null;
let selectedSubtitleTrack = 0;
let selectedQualityLevel = null;
let playerSettingsUserNavigated = false;
let subtitleLoadId = 0;
let activeSubtitleObjectUrl = null;
let subtitlesEnabled = localStorage.getItem(STORAGE_KEY_SUBTITLES) === 'true';

// DOM-Elemente
const video = document.getElementById('video-player');
const playerOverlay = document.getElementById('player-overlay');
const playerHud = document.getElementById('player-hud');
const playerTitle = document.getElementById('player-title');
const playerEpgInfo = document.getElementById('player-epg-info');
const playerSettingsBtn = document.getElementById('player-settings-btn');
const playerSettingsOverlay = document.getElementById('player-settings-overlay');
const playerSettingsCloseBtn = document.getElementById('player-settings-close');
const subtitleBtn = document.getElementById('subtitle-btn');
const timeLeftEl = document.getElementById('player-time-left');
const timeRightEl = document.getElementById('player-time-right');
const progressShowHighlight = document.getElementById('progress-show-highlight');
const progressFillPre = document.getElementById('progress-fill-pre');
const progressFillShow = document.getElementById('progress-fill-show');
const progressShowMarker = document.getElementById('progress-show-marker');
const progressThumb = document.getElementById('progress-thumb');

// Initialisierung
document.addEventListener('DOMContentLoaded', () => {
  applySavedColumnSetting();
  applySavedQualitySetting();
  applySavedFontScaleSetting();
  loadChannels();
  setupNavigation();
  setupSettingsUI();
  setupMediathekSearch();
  setupPlayerTimeline();
  setupPlayerSettings();
  setupSubtitleButton();
  setupInfoTabs();
  setupReadmeContent();
  renderSoftwareLicenses();
  setInterval(updateChannelEpgProgress, 15000);
  updateFocusables();
});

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

// 1. Senderliste laden & rendern
async function loadChannels() {
  if (!channelOrder.length) return [...allChannels];
  const map = new Map(allChannels.map((c) => [c.id, c]));
  const result = [];
  channelOrder.forEach((id) => {
    if (map.has(id)) {
      result.push(map.get(id));
      map.delete(id);
    }
  });
  map.forEach((c) => result.push(c));
  return result;
}

// 2. Senderliste aus lokaler res/data/channel.json + Live-URL-Override via Zapp-API laden
async function loadChannels() {
  const grid = document.getElementById('channel-grid');
  //try {
    const infoRes = await fetch(ZAPP_CHANNEL_URL_LIST).catch(() => null);

    const channels = CHANNEL_INFOS;
    const liveInfoMap = new Map();

    if (infoRes && infoRes.ok) {
      const infoList = await infoRes.json();
      if (Array.isArray(infoList)) {
        infoList.forEach((item) => {
          if (item.id && item.streamUrl) {
            liveInfoMap.set(item.id, item.streamUrl);
          }
        });
      }
    }

    allChannels = channels
      .filter((c) => Boolean(liveInfoMap.get(c.id) || c.stream_url))
      .map((c) => ({
        ...c,
        stream_url: liveInfoMap.get(c.id) || c.stream_url
      }));

    renderChannelGrid();
    renderChannelOrderSettings();
  //} catch (err) {
  //  grid.innerHTML = 'Fehler beim Laden der Senderliste. Bitte prüfen, ob res/data/channel.json existiert.';
  //}

}

function renderChannelGrid() {
  channelEpgRefreshTimers.forEach((timer) => clearTimeout(timer));
  channelEpgRefreshTimers.clear();

  const grid = document.getElementById('channel-grid');
  const ordered = getOrderedChannels();
  const hiddenSet = getHiddenChannels();
  grid.innerHTML = '';

  ordered.forEach((channel) => {
    if (hiddenSet.has(channel.id)) return;

    const card = document.createElement('div');
    card.className = 'channel-card focusable';
    card.tabIndex = 0;
    card.dataset.channelId = channel.id;

    const accentColor = channel.color || '#303f9f';
    card.style.borderLeft = `10px solid ${accentColor}`;

    const leftCol = document.createElement('div');
    leftCol.className = 'channel-left';
    const logoBox = createChannelLogo(channel, accentColor);

    const nameEl = document.createElement('div');
    nameEl.className = 'channel-name';
    nameEl.textContent = channel.name;

    leftCol.appendChild(logoBox);
    leftCol.appendChild(nameEl);

    const rightCol = document.createElement('div');
    rightCol.className = 'channel-right';
    rightCol.innerHTML = `
      <div class="epg-time">Lade Programm...</div>
      <div class="epg-title">${channel.subtitle || 'Live-Stream'}</div>
      <div class="epg-subtitle"></div>
      <div class="epg-progress-track"><div class="epg-progress-fill"></div></div>
    `;

    card.appendChild(leftCol);
    card.appendChild(rightCol);
    card.addEventListener('click', () => playStream(channel.stream_url, channel.name, true, channel.id));
    grid.appendChild(card);

    fetchChannelEpg(channel.id, rightCol);
  });

  updateFocusables();
}

function createChannelLogo(channel, accentColor = channel.color || '#303f9f') {
  const logoBox = document.createElement('div');
  logoBox.className = 'channel-logo-box';

  const baseId = channel.id.split('_')[0];
  const primaryLogo = `res/logos/${channel.logo_name}.svg`;
  const fallbackLogo = `res/logos/channel_logo_${baseId}.svg`;
  const img = document.createElement('img');
  img.className = 'channel-logo-img';
  img.src = primaryLogo;
  img.alt = channel.name;
  img.onerror = () => {
    if (img.src.endsWith(primaryLogo) && fallbackLogo !== primaryLogo) {
      img.src = fallbackLogo;
      return;
    }

    const badge = document.createElement('span');
    badge.className = 'channel-logo-badge';
    badge.style.background = accentColor;
    badge.textContent = channel.name;
    logoBox.innerHTML = '';
    logoBox.appendChild(badge);
  };
  logoBox.appendChild(img);
  return logoBox;
}

async function fetchChannelEpg(channelId, targetContainer = null) {
  try {
    const res = await fetch(`${ZAPP_EPG_BASE_URL}${encodeURIComponent(channelId)}`);
    if (!res.ok) {
      if (targetContainer) scheduleChannelEpgRefresh(channelId, targetContainer, null);
      return null;
    }
    const data = await res.json();
    const show = Array.isArray(data.shows) ? data.shows[0] : data.shows;
    if (!show) {
      if (targetContainer) scheduleChannelEpgRefresh(channelId, targetContainer, null);
      return null;
    }

    epgCache[channelId] = show;

    if (targetContainer) {
      updateCardEpgUI(targetContainer, show);
      scheduleChannelEpgRefresh(channelId, targetContainer, show);
    }
    return show;
  } catch (e) {
    if (targetContainer) {
      const timeEl = targetContainer.querySelector('.epg-time');
      if (timeEl) timeEl.textContent = 'Live';
      scheduleChannelEpgRefresh(channelId, targetContainer, null);
    }
    return null;
  }
}

function scheduleChannelEpgRefresh(channelId, targetContainer, show) {
  const existingTimer = channelEpgRefreshTimers.get(channelId);
  if (existingTimer) clearTimeout(existingTimer);

  if (!targetContainer.isConnected) {
    channelEpgRefreshTimers.delete(channelId);
    return;
  }

  const endMs = show && show.endTime ? new Date(show.endTime).getTime() : NaN;
  const untilEndMs = endMs - Date.now();
  const delayMs = Number.isFinite(endMs) && untilEndMs > 0
    ? untilEndMs + 3000
    : 30000;
  const timer = setTimeout(() => {
    channelEpgRefreshTimers.delete(channelId);
    if (targetContainer.isConnected) {
      fetchChannelEpg(channelId, targetContainer);
    }
  }, delayMs);

  channelEpgRefreshTimers.set(channelId, timer);
}

function updateChannelEpgProgress() {
  document.querySelectorAll('.channel-card').forEach((card) => {
    const show = epgCache[card.dataset.channelId];
    if (show) {
      updateCardEpgProgress(card.querySelector('.channel-right'), show);
    }
  });
}

function formatClock(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

function updateCardEpgUI(container, show) {
  const timeEl = container.querySelector('.epg-time');
  const titleEl = container.querySelector('.epg-title');
  const subEl = container.querySelector('.epg-subtitle');

  const startStr = formatClock(show.startTime);
  const endStr = formatClock(show.endTime);
  if (timeEl) timeEl.textContent = startStr && endStr ? `${startStr} – ${endStr}` : 'Live';
  if (titleEl) titleEl.textContent = show.title || 'Live-Stream';
  if (subEl) subEl.textContent = show.subtitle || '';

  updateCardEpgProgress(container, show);
}

function updateCardEpgProgress(container, show) {
  const fillEl = container && container.querySelector('.epg-progress-fill');
  if (!fillEl) return;

  const startMs = new Date(show.startTime).getTime();
  const endMs = new Date(show.endTime).getTime();
  const nowMs = Date.now();
  const pct = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
    ? Math.min(100, Math.max(0, ((nowMs - startMs) / (endMs - startMs)) * 100))
    : 0;
  fillEl.style.width = `${pct.toFixed(1)}%`;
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

  const resetBtn = document.getElementById('reset-settings-btn');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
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
      updateFocusables();
    });
  }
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

// 2. MediathekViewWeb API Abfrage
function setupMediathekSearch() {
  const input = document.getElementById('search-input');
  const btn = document.getElementById('search-btn');
  const resultsContainer = document.getElementById('mediathek-results');

  const performSearch = async () => {
    const queryText = input.value.trim();
    if (!queryText) return;

    resultsContainer.innerHTML = 'Suche in Mediatheken...';

    const payload = {
      queries: [{ fields: ['title', 'topic'], query: queryText }],
      sortBy: 'timestamp',
      sortOrder: 'desc',
      future: false,
      offset: 0,
      size: 20
    };

    try {
      const response = await fetch(MEDIATHEK_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify(payload)
      });
      const data = await response.json();
      const items = data.result?.results || [];

      resultsContainer.innerHTML = '';
      if (items.length === 0) {
        resultsContainer.innerHTML = 'Keine Sendungen gefunden.';
        return;
      }

      items.forEach((item) => {
        const videoUrl = item.url_video_hd || item.url_video;
        if (!videoUrl) return;

        const durationMin = Math.round((item.duration || 0) / 60);
        const row = document.createElement('div');
        row.className = 'result-item focusable';
        row.tabIndex = 0;
        row.innerHTML = `
          <div>
            <div class="result-meta">${item.channel} • ${item.topic} • ${durationMin} Min.</div>
            <div class="result-title">${item.title}</div>
          </div>
        `;

        row.addEventListener('click', () => playStream(videoUrl, `${item.channel}: ${item.title}`, false, null, item.url_subtitle || null));
        resultsContainer.appendChild(row);
      });
      updateFocusables();
    } catch (e) {
      resultsContainer.innerHTML = 'Fehler bei der Mediathek-Abfrage.';
    }
  };

  btn.addEventListener('click', performSearch);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') performSearch();
  });
}

// 3. Video-Player, Untertitel & Positionsbalken
function formatTime(totalSeconds) {
  const sec = Math.max(0, Math.floor(Math.abs(totalSeconds)));
  const hours = Math.floor(sec / 3600);
  const minutes = Math.floor((sec % 3600) / 60);
  const seconds = sec % 60;

  const pad = (n) => String(n).padStart(2, '0');
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}

function updateTimelineUI() {
  if (playerOverlay.classList.contains('hidden')) return;

  if (isCurrentStreamLive) {
    if (video.seekable && video.seekable.length > 0) {
      const start = video.seekable.start(0);
      const liveEdge = video.seekable.end(video.seekable.length - 1);
      if (fixedRewindWindow <= 0) {
        fixedRewindWindow = Math.max(1, liveEdge - start);
      }
      const windowLength = fixedRewindWindow;
      const offsetBehindLive = Math.max(0, liveEdge - video.currentTime);

      timeLeftEl.textContent = `-${formatTime(windowLength)}`;

      if (offsetBehindLive < 5) {
        timeRightEl.textContent = 'LIVE';
        timeRightEl.classList.add('is-live');
      } else {
        timeRightEl.textContent = `-${formatTime(offsetBehindLive)}`;
        timeRightEl.classList.remove('is-live');
      }

      const playheadRatio = Math.min(1, Math.max(0, 1 - offsetBehindLive / windowLength));
      const playheadPct = playheadRatio * 100;

      // Aktuelle Sendung im Timeshift-Fenster hervorheben
      const show = activeChannelId ? epgCache[activeChannelId] : null;
      let showStartPct = null;
      if (show && show.startTime) {
        const showStartMs = new Date(show.startTime).getTime();
        const elapsedShowSec = Math.max(0, (Date.now() - showStartMs) / 1000);
        const startRatio = Math.min(1, Math.max(0, 1 - elapsedShowSec / windowLength));
        showStartPct = startRatio * 100;
      }

      if (showStartPct !== null && showStartPct < 99.5) {
        progressShowHighlight.style.left = `${showStartPct.toFixed(2)}%`;
        progressShowHighlight.style.width = `${(100 - showStartPct).toFixed(2)}%`;
        progressShowMarker.style.left = `${showStartPct.toFixed(2)}%`;
        progressShowMarker.style.display = 'block';

        if (playheadPct <= showStartPct) {
          progressFillPre.style.width = `${playheadPct.toFixed(2)}%`;
          progressFillShow.style.width = '0%';
        } else {
          progressFillPre.style.width = `${showStartPct.toFixed(2)}%`;
          progressFillShow.style.left = `${showStartPct.toFixed(2)}%`;
          progressFillShow.style.width = `${(playheadPct - showStartPct).toFixed(2)}%`;
        }
      } else {
        progressShowHighlight.style.width = '0%';
        progressShowMarker.style.display = 'none';
        progressFillPre.style.width = `${playheadPct.toFixed(2)}%`;
        progressFillShow.style.width = '0%';
      }

      progressThumb.style.left = `${playheadPct.toFixed(2)}%`;
    } else {
      timeLeftEl.textContent = '-00:00';
      timeRightEl.textContent = 'LIVE';
      timeRightEl.classList.add('is-live');
      progressShowHighlight.style.width = '0%';
      progressShowMarker.style.display = 'none';
      progressFillPre.style.width = '100%';
      progressFillShow.style.width = '0%';
      progressThumb.style.left = '100%';
    }
  } else {
    const duration = video.duration || 0;
    const current = video.currentTime || 0;
    timeLeftEl.textContent = formatTime(current);
    timeRightEl.textContent = formatTime(duration);
    timeRightEl.classList.remove('is-live');

    progressShowHighlight.style.width = '0%';
    progressShowMarker.style.display = 'none';
    progressFillShow.style.width = '0%';

    const pct = duration > 0 ? Math.min(100, (current / duration) * 100).toFixed(2) : 0;
    progressFillPre.style.width = `${pct}%`;
    progressThumb.style.left = `${pct}%`;
  }
}

function setupPlayerTimeline() {
  video.addEventListener('timeupdate', updateTimelineUI);
  video.addEventListener('progress', updateTimelineUI);
  video.addEventListener('seeking', updateTimelineUI);
}

function setupPlayerSettings() {
  playerSettingsBtn.addEventListener('click', openPlayerSettings);
  playerSettingsCloseBtn.addEventListener('click', closePlayerSettings);
  playerSettingsOverlay.addEventListener('click', (event) => {
    if (event.target === playerSettingsOverlay) closePlayerSettings();
  });
}

function openPlayerSettings() {
  playerSettingsUserNavigated = false;
  renderPlayerSettings();
  playerSettingsOverlay.classList.remove('hidden');
  showHud();

  const firstOption = playerSettingsOverlay.querySelector('.player-setting-option.selected')
    || playerSettingsOverlay.querySelector('.player-setting-option');
  (firstOption || playerSettingsCloseBtn).focus();
}

function closePlayerSettings() {
  playerSettingsOverlay.classList.add('hidden');
  playerSettingsUserNavigated = false;
  showHud();
  playerSettingsBtn.focus();
}

function getHighestQualityLevelIndex() {
  if (!hls || !hls.levels || hls.levels.length === 0) return -1;

  let highestIndex = 0;
  for (let i = 1; i < hls.levels.length; i++) {
    const level = hls.levels[i];
    const highest = hls.levels[highestIndex];
    if ((level.height || 0) > (highest.height || 0)
      || ((level.height || 0) === (highest.height || 0) && (level.bitrate || 0) > (highest.bitrate || 0))) {
      highestIndex = i;
    }
  }
  return highestIndex;
}

function getDefaultQualitySelection() {
  const highestLevel = getHighestQualityLevelIndex();
  if (highestLevel < 0) return { levelIndex: -1, selectionValue: -1 };

  const preference = getSavedQuality();
  if (preference === 'auto') {
    return { levelIndex: highestLevel, selectionValue: -1 };
  }

  const maxHeight = Number(preference);
  let selectedIndex = -1;
  for (let i = 0; i < hls.levels.length; i++) {
    const level = hls.levels[i];
    const height = level.height || 0;
    if (height > maxHeight) continue;

    const selected = selectedIndex >= 0 ? hls.levels[selectedIndex] : null;
    if (!selected || height > (selected.height || 0)
      || (height === (selected.height || 0) && (level.bitrate || 0) > (selected.bitrate || 0))) {
      selectedIndex = i;
    }
  }

  if (selectedIndex < 0) {
    selectedIndex = 0;
    for (let i = 1; i < hls.levels.length; i++) {
      const level = hls.levels[i];
      const selected = hls.levels[selectedIndex];
      if ((level.height || 0) < (selected.height || 0)
        || ((level.height || 0) === (selected.height || 0) && (level.bitrate || 0) < (selected.bitrate || 0))) {
        selectedIndex = i;
      }
    }
  }

  return { levelIndex: selectedIndex, selectionValue: selectedIndex };
}

function formatQualityLabel(level) {
  const resolution = level.height
    ? `${level.height}p`
    : (level.width ? `${level.width}px` : 'Qualität');
  const bitrate = level.bitrate ? ` • ${Math.round(level.bitrate / 1000)} kb/s` : '';
  return `${resolution}${bitrate}`;
}

function getTrackOptionLabel(track, index, type) {
  const name = track.name || track.label || '';
  const language = track.lang || track.language || '';
  let label = name || language || `${type} ${index + 1}`;
  if (name && language && name.toLowerCase() !== language.toLowerCase()) {
    label += ` (${language})`;
  }
  return label;
}

function renderSettingOptions(containerId, group, options, selectedValue, unavailableMessage, onSelect) {
  const container = document.getElementById(containerId);
  container.innerHTML = '';

  if (options.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'player-setting-empty';
    empty.textContent = unavailableMessage;
    container.appendChild(empty);
    return;
  }

  options.forEach((option) => {
    const button = document.createElement('button');
    const selected = String(option.value) === String(selectedValue);
    button.className = `player-setting-option focusable${selected ? ' selected' : ''}`;
    button.textContent = option.label;
    button.dataset.settingGroup = group;
    button.dataset.settingValue = String(option.value);
    button.setAttribute('aria-pressed', String(selected));
    button.addEventListener('click', () => {
      playerSettingsUserNavigated = true;
      onSelect(option.value);
      showHud();
      renderPlayerSettings();
      focusPlayerSetting(group, option.value);
    });
    container.appendChild(button);
  });
}

function focusPlayerSetting(group, value) {
  const options = playerSettingsOverlay.querySelectorAll('.player-setting-option');
  for (let i = 0; i < options.length; i++) {
    if (options[i].dataset.settingGroup === group
      && options[i].dataset.settingValue === String(value)) {
      options[i].focus();
      return;
    }
  }
}

function renderPlayerSettings() {
  const qualityOptions = [];
  let selectedQuality = null;
  let qualityUnavailableMessage = 'Für diesen Stream nicht verfügbar';
  if (hls) {
    qualityUnavailableMessage = 'Qualitätsstufen werden geladen …';
    if (hls.levels && hls.levels.length > 0) {
      qualityOptions.push({ value: -1, label: 'Automatisch' });
      hls.levels
        .map((level, index) => ({ value: index, label: formatQualityLabel(level), level }))
        .sort((a, b) => (b.level.height || 0) - (a.level.height || 0)
          || (b.level.bitrate || 0) - (a.level.bitrate || 0))
        .forEach((option) => qualityOptions.push(option));
      selectedQuality = selectedQualityLevel === null ? hls.currentLevel : selectedQualityLevel;
    }
  }
  renderSettingOptions(
    'quality-options',
    'quality',
    qualityOptions,
    selectedQuality,
    qualityUnavailableMessage,
    (value) => {
      if (hls) {
        const selection = Number(value);
        if (selection === -1) {
          const highestLevel = getHighestQualityLevelIndex();
          selectedQualityLevel = -1;
          if (highestLevel >= 0) hls.currentLevel = highestLevel;
        } else {
          selectedQualityLevel = selection;
          hls.currentLevel = selection;
        }
      }
    }
  );

  const audioOptions = [];
  let selectedAudio = null;
  let audioUnavailableMessage = 'Kein Audiostream auswählbar';
  if (hls && hls.audioTracks && hls.audioTracks.length > 0) {
    audioOptions.push({ value: -1, label: 'Automatisch' });
    hls.audioTracks.forEach((track, index) => {
      audioOptions.push({ value: index, label: getTrackOptionLabel(track, index, 'Audio') });
    });
    selectedAudio = hls.audioTrack;
  } else if (video.audioTracks && video.audioTracks.length > 0) {
    for (let i = 0; i < video.audioTracks.length; i++) {
      audioOptions.push({
        value: i,
        label: getTrackOptionLabel(video.audioTracks[i], i, 'Audio')
      });
      if (video.audioTracks[i].enabled) selectedAudio = i;
    }
    if (selectedAudio === null) selectedAudio = 0;
  }
  renderSettingOptions(
    'audio-options',
    'audio',
    audioOptions,
    selectedAudio,
    audioUnavailableMessage,
    (value) => {
      const trackIndex = Number(value);
      if (hls && hls.audioTracks && hls.audioTracks.length > 0) {
        hls.audioTrack = trackIndex;
      } else if (video.audioTracks) {
        for (let i = 0; i < video.audioTracks.length; i++) {
          video.audioTracks[i].enabled = i === trackIndex;
        }
      }
    }
  );

  let selectedSubtitle = subtitlesEnabled ? selectedSubtitleTrack : -1;
  let subtitleTracks = [];
  if (hls && hls.subtitleTracks && hls.subtitleTracks.length > 0) {
    subtitleTracks = hls.subtitleTracks;
  } else if (video.textTracks && video.textTracks.length > 0) {
    subtitleTracks = Array.from(video.textTracks);
  }
  const subtitleOptions = subtitleTracks.length > 0
    ? [{ value: -1, label: 'Aus' }]
    : [];
  subtitleTracks.forEach((track, index) => {
    subtitleOptions.push({
      value: index,
      label: getTrackOptionLabel(track, index, 'Untertitel')
    });
  });
  renderSettingOptions(
    'subtitle-options',
    'subtitle',
    subtitleOptions,
    selectedSubtitle,
    'Keine Untertitel verfügbar',
    (value) => {
      const trackIndex = Number(value);
      subtitlesEnabled = trackIndex >= 0;
      if (subtitlesEnabled) selectedSubtitleTrack = trackIndex;
      localStorage.setItem(STORAGE_KEY_SUBTITLES, String(subtitlesEnabled));
      applySubtitleState();
    }
  );
}

function refreshOpenPlayerSettings() {
  if (playerSettingsOverlay.classList.contains('hidden')) return;

  const focused = document.activeElement;
  const group = focused.dataset ? focused.dataset.settingGroup : null;
  const value = focused.dataset ? focused.dataset.settingValue : null;
  renderPlayerSettings();
  if (playerSettingsUserNavigated && group && value !== null) {
    focusPlayerSetting(group, value);
    return;
  }

  const selectedQuality = playerSettingsOverlay.querySelector('#quality-options .selected');
  if (selectedQuality) {
    selectedQuality.focus();
  } else if (focused === playerSettingsCloseBtn) {
    playerSettingsCloseBtn.focus();
  }
}

function setupSubtitleButton() {
  subtitleBtn.addEventListener('click', () => {
    subtitlesEnabled = !subtitlesEnabled;
    localStorage.setItem(STORAGE_KEY_SUBTITLES, String(subtitlesEnabled));
    applySubtitleState();
    if (!playerSettingsOverlay.classList.contains('hidden')) renderPlayerSettings();
    showHud();
  });
}

function applySubtitleState() {
  if (hls) {
    hls.subtitleDisplay = subtitlesEnabled;
    if (hls.subtitleTracks && hls.subtitleTracks.length > 0) {
      if (selectedSubtitleTrack >= hls.subtitleTracks.length) selectedSubtitleTrack = 0;
      hls.subtitleTrack = subtitlesEnabled ? selectedSubtitleTrack : -1;
      subtitleBtn.textContent = subtitlesEnabled ? 'UT: An' : 'UT: Aus';
      subtitleBtn.classList.toggle('active', subtitlesEnabled);
      return;
    }
  }

  const tracks = video.textTracks;
  if (tracks && tracks.length > 0) {
    if (selectedSubtitleTrack >= tracks.length) selectedSubtitleTrack = 0;
    for (let i = 0; i < tracks.length; i++) {
      tracks[i].mode = subtitlesEnabled && i === selectedSubtitleTrack ? 'showing' : 'hidden';
    }
    subtitleBtn.textContent = subtitlesEnabled ? 'UT: An' : 'UT: Aus';
    subtitleBtn.classList.toggle('active', subtitlesEnabled);
  } else {
    subtitleBtn.textContent = 'UT: Keine';
    subtitleBtn.classList.remove('active');
  }
}

function parseTtmlTime(value) {
  const timestamp = value.trim();
  const clockMatch = timestamp.match(/^(\d+):(\d{2}):(\d{2})(?:\.(\d+))?$/);
  if (clockMatch) {
    const fraction = clockMatch[4] ? Number(`0.${clockMatch[4]}`) : 0;
    return Number(clockMatch[1]) * 3600
      + Number(clockMatch[2]) * 60
      + Number(clockMatch[3])
      + fraction;
  }

  const offsetMatch = timestamp.match(/^(\d+(?:\.\d+)?)(ms|h|m|s)$/);
  if (!offsetMatch) return null;

  const valueInUnits = Number(offsetMatch[1]);
  const unitMultipliers = { ms: 0.001, s: 1, m: 60, h: 3600 };
  return valueInUnits * unitMultipliers[offsetMatch[2]];
}

function formatVttTimestamp(seconds) {
  const totalMilliseconds = Math.round(seconds * 1000);
  const hours = Math.floor(totalMilliseconds / 3600000);
  const minutes = Math.floor((totalMilliseconds % 3600000) / 60000);
  const remainingMilliseconds = totalMilliseconds % 60000;
  const wholeSeconds = Math.floor(remainingMilliseconds / 1000);
  const milliseconds = remainingMilliseconds % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(wholeSeconds).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`;
}

function getTtmlParagraphText(paragraph) {
  function collectText(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    if (node.localName === 'br') return '\n';
    return Array.from(node.childNodes).map(collectText).join('');
  }

  return collectText(paragraph)
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function convertTtmlToVtt(ttml) {
  const ttmlDocument = new DOMParser().parseFromString(ttml, 'application/xml');
  if (ttmlDocument.querySelector('parsererror')) {
    throw new Error('Die TTML-Untertiteldatei enthält ungültiges XML.');
  }

  const cues = Array.from(ttmlDocument.getElementsByTagNameNS('*', 'p'))
    .map((paragraph) => {
      const begin = parseTtmlTime(paragraph.getAttribute('begin') || '');
      const endValue = paragraph.getAttribute('end');
      const durationValue = paragraph.getAttribute('dur');
      const duration = durationValue ? parseTtmlTime(durationValue) : null;
      const end = endValue
        ? parseTtmlTime(endValue)
        : duration !== null && begin !== null
          ? begin + duration
          : null;
      const text = getTtmlParagraphText(paragraph);

      if (begin === null || end === null || end <= begin || !text) return null;
      return `${formatVttTimestamp(begin)} --> ${formatVttTimestamp(end)} line:90% position:50% align:center\n${text}`;
    })
    .filter(Boolean);

  if (cues.length === 0) {
    throw new Error('Die TTML-Untertiteldatei enthält keine verwendbaren Cues.');
  }
  return `WEBVTT\n\n${cues.join('\n\n')}\n`;
}

async function loadExternalSubtitle(url, requestId) {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const content = await response.text();
    const trimmedContent = content.trimStart();
    const isWebVtt = /^WEBVTT(?:\s|$)/.test(trimmedContent);
    const isTtml = /(?:ttml|xml)/i.test(response.headers.get('content-type') || '')
      || /<(?:[\w.-]+:)?tt(?:\s|>)/i.test(trimmedContent);
    if (!isWebVtt && !isTtml) {
      throw new Error('Das Untertitelformat wird nicht unterstützt.');
    }

    const vtt = isTtml ? convertTtmlToVtt(content) : content;
    if (requestId !== subtitleLoadId) return;

    activeSubtitleObjectUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = 'Deutsch';
    track.srclang = 'de';
    track.src = activeSubtitleObjectUrl;
    track.addEventListener('load', () => {
      applySubtitleState();
      refreshOpenPlayerSettings();
    }, { once: true });
    track.addEventListener('error', () => {
      console.error(new Error('Die konvertierten externen Untertitel konnten nicht geladen werden.'));
      applySubtitleState();
      refreshOpenPlayerSettings();
    }, { once: true });
    video.appendChild(track);
    track.track.mode = subtitlesEnabled ? 'showing' : 'hidden';
  } catch (error) {
    if (requestId !== subtitleLoadId) return;
    console.error(new Error(`Externe Untertitel konnten nicht geladen werden: ${url}`), error);
    applySubtitleState();
    refreshOpenPlayerSettings();
  }
}

async function updatePlayerEpg(channelId) {
  if (!channelId || activeChannelId !== channelId) return;
  const show = await fetchChannelEpg(channelId);
  if (!show || activeChannelId !== channelId) return;

  playerTitle.textContent = `${activeChannelName}: ${show.title || 'Live-Stream'}`;
  const startStr = formatClock(show.startTime);
  const endStr = formatClock(show.endTime);
  const sub = show.subtitle ? ` • ${show.subtitle}` : '';
  playerEpgInfo.textContent = startStr && endStr ? `${startStr} – ${endStr}${sub}` : '';

  clearTimeout(epgRefreshTimer);
  if (show.endTime) {
    const delayMs = new Date(show.endTime).getTime() - Date.now() + 3000;
    if (delayMs > 5000 && delayMs < 6 * 3600 * 1000) {
      epgRefreshTimer = setTimeout(() => {
        updatePlayerEpg(channelId);
        showHud();
      }, delayMs);
    }
  }
}

function playStream(url, title, isLive = false, channelId = null, externalSubtitleUrl = null) {
  const requestId = ++subtitleLoadId;
  isCurrentStreamLive = isLive;
  activeChannelId = channelId;
  activeChannelName = title;
  fixedRewindWindow = 0;
  selectedSubtitleTrack = 0;
  selectedQualityLevel = null;

  playerTitle.textContent = title;
  playerEpgInfo.textContent = '';
  subtitleBtn.textContent = subtitlesEnabled ? 'UT: An' : 'UT: Aus';
  subtitleBtn.classList.toggle('active', subtitlesEnabled);

  playerOverlay.classList.remove('hidden');
  updateTimelineUI();
  showHud();

  if (document.activeElement) {
    document.activeElement.blur();
  }

  if (hls) {
    hls.destroy();
    hls = null;
  }

  // Alte externe Track-Elemente entfernen
  video.querySelectorAll('track').forEach((t) => t.remove());
  if (activeSubtitleObjectUrl) {
    URL.revokeObjectURL(activeSubtitleObjectUrl);
    activeSubtitleObjectUrl = null;
  }

  if (externalSubtitleUrl) {
    loadExternalSubtitle(externalSubtitleUrl, requestId);
  }

  if (url.includes('.m3u8') && Hls.isSupported()) {
    hls = new Hls({
      liveSyncDurationCount: 3,
      enableWebVTT: true,
      subtitleDisplay: subtitlesEnabled
    });
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(Hls.Events.LEVEL_LOADED, (_, data) => {
      if (isCurrentStreamLive && fixedRewindWindow <= 0 && data.details?.totalduration) {
        fixedRewindWindow = Math.max(1, data.details.totalduration);
      }
    });
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      const defaultQuality = getDefaultQualitySelection();
      if (defaultQuality.levelIndex >= 0) {
        selectedQualityLevel = defaultQuality.selectionValue;
        hls.currentLevel = defaultQuality.levelIndex;
      }
      applySubtitleState();
      refreshOpenPlayerSettings();
      video.play();
    });
    hls.on(Hls.Events.LEVELS_UPDATED, refreshOpenPlayerSettings);
    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, refreshOpenPlayerSettings);
    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
      applySubtitleState();
      refreshOpenPlayerSettings();
    });
  } else {
    video.src = url;
    video.addEventListener('loadedmetadata', () => {
      applySubtitleState();
      refreshOpenPlayerSettings();
    }, { once: true });
    video.play();
  }

  if (isLive && channelId) {
    updatePlayerEpg(channelId);
  }
}

function stopStream() {
  clearTimeout(epgRefreshTimer);
  subtitleLoadId++;
  activeChannelId = null;
  playerSettingsOverlay.classList.add('hidden');
  video.pause();
  video.querySelectorAll('track').forEach((t) => t.remove());
  if (activeSubtitleObjectUrl) {
    URL.revokeObjectURL(activeSubtitleObjectUrl);
    activeSubtitleObjectUrl = null;
  }
  video.removeAttribute('src');
  video.load();
  if (hls) {
    hls.destroy();
    hls = null;
  }
  playerOverlay.classList.add('hidden');
}

function isHudVisible() {
  return !playerHud.classList.contains('fade');
}

function showHud() {
  playerHud.classList.remove('fade');
  clearTimeout(hudTimeout);
  if (!playerSettingsOverlay.classList.contains('hidden')) return;

  hudTimeout = setTimeout(hideHud, 4500);
}

function hideHud() {
  clearTimeout(hudTimeout);
  playerHud.classList.add('fade');
  if (playerHud.contains(document.activeElement)) {
    document.activeElement.blur();
  }
}

async function setupReadmeContent() {
  const container = document.getElementById('readme-content');
  if (!container) return;

  try {
    const response = await fetch('README.md', { cache: 'no-store' });
    if (!response.ok) throw new Error(`README konnte nicht geladen werden (${response.status})`);
    const markdown = await response.text();
    container.innerHTML = marked.parse(markdown, { gfm: true, breaks: false });

    container.querySelectorAll('a[href]').forEach((link) => {
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener');
    });
    container.querySelectorAll('img').forEach((image) => {
      if (/banner/i.test(image.getAttribute('src') || '')) {
        const banner = document.createElement('div');
        banner.className = 'about-banner';
        image.replaceWith(banner);
        banner.appendChild(image);
      } else {
        const screenshot = document.createElement('div');
        screenshot.className = 'about-screenshot';
        image.replaceWith(screenshot);
        screenshot.appendChild(image);
      }
    });
  } catch (error) {
    container.innerHTML = '<p class="info-error">Die README.md konnte nicht geladen werden.</p>';
  }
}

function renderSoftwareLicenses() {
  const container = document.getElementById('software-license-list');
  container.textContent = '';

  USED_SOFTWARE.forEach((software, index) => {
    const entry = document.createElement('article');
    entry.className = 'software-license-entry';

    const heading = document.createElement('div');
    heading.className = 'software-license-heading';

    const name = document.createElement('span');
    name.className = 'software-license-name';
    name.textContent = software.name;
    heading.appendChild(name);

    if (software.version && software.version !== 'N/A') {
      const version = document.createElement('span');
      version.className = 'software-license-version';
      version.textContent = software.version;
      heading.appendChild(version);
    }

    const usage = document.createElement('p');
    usage.className = 'software-license-usage';
    usage.textContent = software.usage || '';

    const actions = document.createElement('div');
    actions.className = 'software-license-actions';

    if (software.project_url) {
      const projectLink = document.createElement('a');
      projectLink.className = 'software-project-button focusable';
      projectLink.href = software.project_url;
      projectLink.target = '_blank';
      projectLink.rel = 'noopener';
      projectLink.setAttribute('aria-label', `Projektseite von ${software.name} öffnen`);
      projectLink.textContent = `🌐 ${software.project_url}`;
      actions.appendChild(projectLink);
    }

    const details = document.createElement('div');
    details.id = `software-license-details-${index}`;
    details.className = 'software-license-details';
    details.hidden = true;

    const toggle = document.createElement('button');
    toggle.className = 'software-license-toggle focusable';
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', details.id);

    const toggleIcon = document.createElement('span');
    toggleIcon.className = 'software-license-toggle-icon';
    toggleIcon.textContent = '▸';
    toggle.appendChild(toggleIcon);

    const licenseName = document.createElement('span');
    licenseName.textContent = software.license || 'Lizenztext';
    toggle.appendChild(licenseName);

    toggle.addEventListener('click', () => {
      const expanded = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!expanded));
      toggleIcon.textContent = expanded ? '▸' : '▾';
      details.hidden = expanded;

      if (!expanded && !details.dataset.loaded) {
        details.textContent = '';
        loadSoftwareLicense(software, details);
      }
    });

    actions.appendChild(toggle);
    entry.appendChild(heading);
    entry.appendChild(usage);
    entry.appendChild(actions);
    entry.appendChild(details);
    container.appendChild(entry);
  });
}

async function loadSoftwareLicense(software, details) {
  if (!software.license_file) {
    details.textContent = 'Für diesen Eintrag ist keine separate Lizenzdatei hinterlegt.';
    details.dataset.loaded = 'true';
    return;
  }

  try {
    const response = await fetch(software.license_file);
    if (!response.ok) {
      throw new Error(`Laden der Lizenzdatei fehlgeschlagen (${response.status}): ${software.license_file}`);
    }

    const licenseText = await response.text();
    const pre = document.createElement('pre');
    pre.className = 'software-license-text';
    pre.textContent = licenseText;
    details.appendChild(pre);
    details.dataset.loaded = 'true';
  } catch (error) {
    console.error(error);
    details.textContent = `Die Lizenzdatei „${software.license_file}“ konnte nicht geladen werden.`;
  }
}

function setupInfoTabs() {
  const tabs = Array.from(document.querySelectorAll('.info-tab'));

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      tabs.forEach((item) => {
        const active = item === tab;
        item.classList.toggle('active', active);
        item.setAttribute('aria-selected', String(active));
      });

      document.querySelectorAll('.info-panel').forEach((panel) => {
        panel.classList.toggle('active', panel.id === `info-panel-${tab.dataset.infoTab}`);
      });
      document.getElementById('content').scrollTop = 0;
    });
  });
}

function scrollContentToBoundary(direction) {
  const content = document.getElementById('content');
  content.scrollTop = direction === 'ArrowDown' ? content.scrollHeight : 0;
}

function scrollInfoContent(direction) {
  const content = document.getElementById('content');
  const amount = Math.max(180, Math.round(content.clientHeight * 0.65));
  content.scrollTop += direction === 'ArrowDown' ? amount : -amount;
}

// 4. Tab-Wechsel & 2D-Raster-Navigation für Fernbedienung
function setupNavigation() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));

      btn.classList.add('active');
      const view = document.getElementById(`view-${btn.dataset.tab}`);
      view.classList.add('active');
      if (!focusFirstInView(view)) updateFocusables();
    });
  });
}

function getVisibleFocusables() {
  return Array.from(document.querySelectorAll('.focusable')).filter(
    (el) => el.offsetParent !== null
  );
}

function focusFirstInView(view) {
  const firstItem = getVisibleFocusables().find((item) => view.contains(item));
  if (!firstItem) return false;

  firstItem.focus();
  firstItem.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  return true;
}

function shouldCenterChannelCard(current, next, direction) {
  if (
    !current.classList.contains('channel-card')
    || !next.classList.contains('channel-card')
    || !['ArrowUp', 'ArrowDown'].includes(direction)
  ) {
    return false;
  }

  const content = document.getElementById('content');
  const contentRect = content.getBoundingClientRect();
  const centerY = contentRect.top + content.clientTop + content.clientHeight / 2;
  const nextRect = next.getBoundingClientRect();
  const nextCenterY = nextRect.top + nextRect.height / 2;
  return direction === 'ArrowDown' ? nextCenterY >= centerY : nextCenterY <= centerY;
}

function centerChannelCard(card) {
  const content = document.getElementById('content');
  const contentRect = content.getBoundingClientRect();
  const centerY = contentRect.top + content.clientTop + content.clientHeight / 2;
  const cardRect = card.getBoundingClientRect();
  const cardCenterY = cardRect.top + cardRect.height / 2;
  const startScrollTop = content.scrollTop;
  const targetScrollTop = Math.max(
    0,
    Math.min(
      content.scrollHeight - content.clientHeight,
      startScrollTop + cardCenterY - centerY
    )
  );

  if (channelScrollAnimationFrame !== null) {
    cancelAnimationFrame(channelScrollAnimationFrame);
    channelScrollAnimationFrame = null;
  }

  if (document.hidden || targetScrollTop === startScrollTop) {
    content.scrollTop = targetScrollTop;
    return;
  }

  const duration = 250;
  let startTime = null;
  const animate = (time) => {
    if (startTime === null) startTime = time;
    const progress = Math.min(1, (time - startTime) / duration);
    const easedProgress = 1 - (1 - progress) ** 2;
    content.scrollTop = startScrollTop + (targetScrollTop - startScrollTop) * easedProgress;

    if (progress < 1) {
      channelScrollAnimationFrame = requestAnimationFrame(animate);
    } else {
      channelScrollAnimationFrame = null;
    }
  };

  channelScrollAnimationFrame = requestAnimationFrame(animate);
}

function updateFocusables() {
  const items = getVisibleFocusables();
  if (items.length > 0 && !items.includes(document.activeElement)) {
    items[0].focus();
  }
}

function findNext2DElement(current, direction) {
  const allVisible = getVisibleFocusables();
  const items = allVisible.filter((el) => el !== current);
  const cRect = current.getBoundingClientRect();
  const cCenterX = cRect.left + cRect.width / 2;
  const cCenterY = cRect.top + cRect.height / 2;
  const softwarePanel = document.querySelector('#view-info.active #info-panel-software.active');

  if (
    current.dataset.tab === 'info'
    && direction === 'ArrowDown'
    && document.getElementById('view-info').classList.contains('active')
  ) {
    return document.querySelector('#view-info .info-tab.active');
  }

  if (
    current.classList.contains('info-tab')
    && direction === 'ArrowDown'
    && softwarePanel
  ) {
    return softwarePanel.querySelector('.software-project-button, .software-license-toggle');
  }

  const licenseEntry = current.closest('.software-license-entry');
  if (softwarePanel && licenseEntry) {
    const entries = Array.from(softwarePanel.querySelectorAll('.software-license-entry'));
    const entryIndex = entries.indexOf(licenseEntry);
    const isProjectLink = current.classList.contains('software-project-button');
    const isLicenseToggle = current.classList.contains('software-license-toggle');

    if (isProjectLink && direction === 'ArrowRight') {
      return licenseEntry.querySelector('.software-license-toggle');
    }
    if (isLicenseToggle && direction === 'ArrowLeft') {
      return licenseEntry.querySelector('.software-project-button')
        || softwarePanel.querySelector('.software-license-toggle');
    }
    if (direction === 'ArrowDown' && entryIndex < entries.length - 1) {
      return entries[entryIndex + 1].querySelector('.software-project-button, .software-license-toggle');
    }
    if (direction === 'ArrowUp') {
      if (entryIndex > 0) {
        return entries[entryIndex - 1].querySelector('.software-license-toggle, .software-project-button');
      }
      return document.querySelector('#info-tab-software');
    }
  }

  if (current.dataset.tab === 'info' && direction === 'ArrowRight') {
    return document.querySelector('#sidebar .nav-btn[data-tab="settings"]');
  }
  if (current.dataset.tab === 'settings' && direction === 'ArrowLeft') {
    return document.querySelector('#sidebar .nav-btn[data-tab="info"]');
  }

  // Aus der Seitenleiste mit Pfeil-Rechts direkt in den Inhaltsbereich springen
  if (direction === 'ArrowRight' && current.closest('#sidebar')) {
    const contentItems = allVisible.filter((el) => el.closest('#content'));
    if (contentItems.length > 0) {
      let bestContent = contentItems[0];
      let bestDist = Infinity;
      contentItems.forEach((el) => {
        const r = el.getBoundingClientRect();
        const dist = Math.abs((r.top + r.height / 2) - cCenterY) + r.left * 0.2;
        if (dist < bestDist) {
          bestDist = dist;
          bestContent = el;
        }
      });
      return bestContent;
    }
  }

  let verticalGroupFallback = null;
  let candidateItems = items;
  const isVerticalDirection = direction === 'ArrowUp' || direction === 'ArrowDown';
  const activeView = current.closest('#content .view.active');
  if (isVerticalDirection && current.closest('#sidebar')) {
    candidateItems = items.filter((el) => el.closest('#sidebar'));
  } else if (isVerticalDirection && activeView) {
    candidateItems = items.filter((el) => activeView.contains(el));
  }

  const currentSettingsGroup = current.closest('#view-settings.active .settings-group');
  if (currentSettingsGroup && isVerticalDirection) {
    const groups = Array.from(document.querySelectorAll('#view-settings.active .settings-group'));
    const groupIndex = groups.indexOf(currentSettingsGroup);
    const nextGroupIndex = groupIndex + (direction === 'ArrowDown' ? 1 : -1);
    const nextGroup = groups[nextGroupIndex];

    if (nextGroup) {
      const nextGroupItems = allVisible.filter((el) => nextGroup.contains(el));
      verticalGroupFallback = direction === 'ArrowDown'
        ? nextGroupItems[0]
        : nextGroupItems[nextGroupItems.length - 1];
    }

    candidateItems = items.filter((el) => currentSettingsGroup.contains(el));
  }

  let bestCandidate = null;
  let bestScore = Infinity;

  candidateItems.forEach((el) => {
    const rect = el.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const dx = centerX - cCenterX;
    const dy = centerY - cCenterY;

    let isValid = false;
    let score = Infinity;

    if (direction === 'ArrowDown' && dy > 20) {
      isValid = true;
      score = dy + Math.abs(dx) * 2.5;
    } else if (direction === 'ArrowUp' && dy < -20) {
      isValid = true;
      score = Math.abs(dy) + Math.abs(dx) * 2.5;
    } else if (direction === 'ArrowRight' && dx > 20 && Math.abs(dy) < cRect.height * 0.7) {
      isValid = true;
      score = dx + Math.abs(dy) * 3;
    } else if (direction === 'ArrowLeft' && dx < -20 && Math.abs(dy) < cRect.height * 0.7) {
      isValid = true;
      score = Math.abs(dx) + Math.abs(dy) * 3;
    }

    if (isValid && score < bestScore) {
      bestScore = score;
      bestCandidate = el;
    }
  });

  if (!bestCandidate && verticalGroupFallback) {
    return verticalGroupFallback;
  }

  if (!bestCandidate && direction === 'ArrowLeft' && !current.closest('#sidebar')) {
    bestCandidate = document.querySelector('#sidebar .nav-btn.active') || document.querySelector('#sidebar .nav-btn');
  }

  return bestCandidate;
}

function findNextPlayerSettingElement(current, direction) {
  const items = Array.from(playerSettingsOverlay.querySelectorAll('.focusable'))
    .filter((el) => el.offsetParent !== null && el !== current);
  const currentRect = current.getBoundingClientRect();
  const currentX = currentRect.left + currentRect.width / 2;
  const currentY = currentRect.top + currentRect.height / 2;
  let bestCandidate = null;
  let bestScore = Infinity;

  items.forEach((el) => {
    const rect = el.getBoundingClientRect();
    const dx = rect.left + rect.width / 2 - currentX;
    const dy = rect.top + rect.height / 2 - currentY;
    let score = Infinity;

    if (direction === 'ArrowDown' && dy > 20) score = dy + Math.abs(dx) * 2.5;
    if (direction === 'ArrowUp' && dy < -20) score = Math.abs(dy) + Math.abs(dx) * 2.5;
    if (direction === 'ArrowRight' && dx > 20) score = dx + Math.abs(dy) * 3;
    if (direction === 'ArrowLeft' && dx < -20) score = Math.abs(dx) + Math.abs(dy) * 3;

    if (score < bestScore) {
      bestScore = score;
      bestCandidate = el;
    }
  });

  return bestCandidate;
}

document.addEventListener('keyup', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    seekHoldStartTime = null;
  }
});

document.addEventListener('keydown', (e) => {
  // LG webOS Zurück-Taste (461) oder Escape/Backspace
  if (e.keyCode === 461 || e.key === 'Escape' || (e.key === 'Backspace' && document.activeElement.tagName !== 'INPUT')) {
    if (!playerOverlay.classList.contains('hidden')) {
      e.preventDefault();
      if (!playerSettingsOverlay.classList.contains('hidden')) {
        closePlayerSettings();
      } else if (isHudVisible()) {
        hideHud();
      } else {
        stopStream();
        updateFocusables();
      }
    } else {
      const activeView = document.querySelector('#content .view.active');
      if (activeView && activeView.contains(document.activeElement)) {
        e.preventDefault();
        const tab = activeView.id.slice('view-'.length);
        const navButton = document.querySelector(`#sidebar .nav-btn[data-tab="${tab}"]`);
        if (navButton) navButton.focus();
      }
    }
    return;
  }

  // Steuerung im Vollbild-Player
  if (!playerOverlay.classList.contains('hidden')) {
    const isDirectionKey = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key);

    // Wenn HUD ausgeblendet ist: Richtungstaste blendet nur HUD ein
    if (isDirectionKey && !isHudVisible()) {
      e.preventDefault();
      showHud();
      return;
    }

    showHud();

    if (!playerSettingsOverlay.classList.contains('hidden')) {
      if (isDirectionKey) {
        e.preventDefault();
        playerSettingsUserNavigated = true;
        const nextSetting = findNextPlayerSettingElement(document.activeElement, e.key);
        if (nextSetting) nextSetting.focus();
      } else if (e.key === 'Enter' || e.keyCode === 13) {
        e.preventDefault();
        if (document.activeElement && playerSettingsOverlay.contains(document.activeElement)) {
          document.activeElement.click();
        }
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      playerSettingsBtn.focus();
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (document.activeElement === playerSettingsBtn) {
        subtitleBtn.focus();
      } else if (document.activeElement === subtitleBtn) {
        subtitleBtn.blur();
      }
      return;
    }

    if (e.key === 'Enter' || e.keyCode === 13) {
      e.preventDefault();
      if (document.activeElement === playerSettingsBtn) {
        playerSettingsBtn.click();
      } else if (document.activeElement === subtitleBtn) {
        subtitleBtn.click();
      } else {
        video.paused ? video.play() : video.pause();
      }
      return;
    }

    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      if (!e.repeat || seekHoldStartTime === null) {
        seekHoldStartTime = Date.now();
      }
      const heldMs = Date.now() - seekHoldStartTime;
      const step = heldMs >= 2000 ? 60 : 15;
      const delta = e.key === 'ArrowRight' ? step : -step;

      let targetTime = video.currentTime + delta;
      if (video.seekable && video.seekable.length > 0) {
        const minTime = isCurrentStreamLive && fixedRewindWindow > 0
          ? Math.max(video.seekable.start(0), video.seekable.end(video.seekable.length - 1) - fixedRewindWindow)
          : video.seekable.start(0);
        const maxTime = video.seekable.end(video.seekable.length - 1);
        targetTime = Math.min(maxTime, Math.max(minTime, targetTime));
      }
      video.currentTime = targetTime;
      updateTimelineUI();
    }
    return;
  }

  // Enter-Taste löst Klick auf fokussierte Karten/Buttons aus
  if ((e.key === 'Enter' || e.keyCode === 13) && document.activeElement && document.activeElement.tagName !== 'INPUT') {
    e.preventDefault();
    document.activeElement.click();
    return;
  }

  const activeInfoPanel = document.querySelector('#view-info.active .info-panel.active');
  const activeElement = document.activeElement;
  const isExpandedLicense = activeInfoPanel
    && activeInfoPanel.id === 'info-panel-software'
    && activeElement.classList.contains('software-license-toggle')
    && activeElement.getAttribute('aria-expanded') === 'true';
  if (
    activeInfoPanel
    && !activeElement.closest('#sidebar')
    && ['ArrowUp', 'ArrowDown'].includes(e.key)
    && (activeInfoPanel.id === 'info-panel-about' || isExpandedLicense)
  ) {
    e.preventDefault();
    scrollInfoContent(e.key);
    return;
  }

  // 2D-Navigation
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
    if (document.activeElement && document.activeElement.tagName === 'INPUT' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      return;
    }
    e.preventDefault();
    const nextEl = findNext2DElement(document.activeElement, e.key);
    if (nextEl) {
      const shouldCenterCard = shouldCenterChannelCard(document.activeElement, nextEl, e.key);
      nextEl.focus();
      if (shouldCenterCard) {
        centerChannelCard(nextEl);
      } else {
        nextEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    } else if (
      ['ArrowUp', 'ArrowDown'].includes(e.key)
      && document.getElementById('content').contains(document.activeElement)
    ) {
      scrollContentToBoundary(e.key);
    }
  }
});
