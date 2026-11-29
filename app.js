const ZAPP_CHANNELS_URL = 'https://' + 'raw.githubusercontent.com/mediathekview/zapp/main/app/src/main/res/raw/channels.json';
const ZAPP_EPG_BASE_URL = 'https://' + 'api.zapp.mediathekview.de/v1/shows/';
const MEDIATHEK_API_URL = 'https://' + 'mediathekviewweb.de/api/query';

const STORAGE_KEY_ORDER = 'zapp_channel_order_v1';
const STORAGE_KEY_HIDDEN = 'zapp_hidden_channels_v1';
const STORAGE_KEY_COLS = 'zapp_grid_columns_v1';

let hls = null;
let hudTimeout = null;
let epgRefreshInterval = null;
let playerEpgTimeout = null;

let isCurrentStreamLive = false;
let currentLiveChannel = null;
let subtitlesEnabled = false;
let externalVttTrackUrl = null;
let seekHoldStartTime = 0;

let allChannels = [];
let channelOrder = [];
let hiddenChannelIds = new Set();
let gridColumns = 2;
const epgCache = {};

// DOM-Elemente
const video = document.getElementById('video-player');
const playerOverlay = document.getElementById('player-overlay');
const playerHud = document.getElementById('player-hud');
const playerTitle = document.getElementById('player-title');
const playerEpgInfo = document.getElementById('player-epg-info');
const subtitleBtn = document.getElementById('subtitle-btn');
const timeLeftEl = document.getElementById('player-time-left');
const timeRightEl = document.getElementById('player-time-right');
const progressFill = document.getElementById('progress-fill');
const progressThumb = document.getElementById('progress-thumb');

// Initialisierung
document.addEventListener('DOMContentLoaded', () => {
  loadUserPreferences();
  applyGridColumns(gridColumns);
  loadChannels();
  setupNavigation();
  setupMediathekSearch();
  setupSettingsView();
  setupPlayerTimeline();
  setupSubtitleToggle();
  updateFocusables();
});

// 0. Einstellungen laden & speichern
function loadUserPreferences() {
  try {
    const savedOrder = JSON.parse(localStorage.getItem(STORAGE_KEY_ORDER) || '[]');
    if (Array.isArray(savedOrder)) channelOrder = savedOrder;

    const savedHidden = JSON.parse(localStorage.getItem(STORAGE_KEY_HIDDEN) || '[]');
    if (Array.isArray(savedHidden)) hiddenChannelIds = new Set(savedHidden);

    const savedCols = parseInt(localStorage.getItem(STORAGE_KEY_COLS), 10);
    if ([1, 2, 3, 4].includes(savedCols)) gridColumns = savedCols;
  } catch (e) {
    // Fallback auf Standardwerte
  }
}

function saveUserPreferences() {
  localStorage.setItem(STORAGE_KEY_ORDER, JSON.stringify(channelOrder));
  localStorage.setItem(STORAGE_KEY_HIDDEN, JSON.stringify(Array.from(hiddenChannelIds)));
  localStorage.setItem(STORAGE_KEY_COLS, String(gridColumns));
}

function applyGridColumns(cols) {
  gridColumns = cols;
  const grid = document.getElementById('channel-grid');
  if (grid) {
    grid.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
  }
  document.querySelectorAll('.col-btn').forEach((btn) => {
    btn.classList.toggle('active', parseInt(btn.dataset.cols, 10) === cols);
  });
}

function getOrderedChannels() {
  const map = new Map(allChannels.map((c) => [c.id, c]));
  const ordered = [];

  channelOrder.forEach((id) => {
    if (map.has(id)) {
      ordered.push(map.get(id));
      map.delete(id);
    }
  });

  map.forEach((ch) => ordered.push(ch));
  return ordered;
}

// 1. Senderliste + lokale SVGs (res/logos/channel_logo_<id>.svg)
async function loadChannels() {
  const grid = document.getElementById('channel-grid');
  try {
    const response = await fetch(ZAPP_CHANNELS_URL);
    const rawChannels = await response.json();
    allChannels = rawChannels.filter((ch) => Boolean(ch.stream_url));

    if (channelOrder.length === 0) {
      channelOrder = allChannels.map((c) => c.id);
    }

    renderChannelGrid();
    renderSettingsChannelList();
    refreshAllEpgData();

    clearInterval(epgRefreshInterval);
    epgRefreshInterval = setInterval(refreshAllEpgData, 60000);
  } catch (err) {
    grid.innerHTML = 'Fehler beim Laden der Senderliste. Bitte Internetverbindung prüfen.';
  }
}

function createLogoElement(channel) {
  const logoBox = document.createElement('div');
  logoBox.className = 'channel-logo-box';

  const accentColor = channel.color || '#4da3ff';
  const primaryPath = `res/logos/channel_logo_${channel.id}.svg`;
  const baseId = channel.id.split('_')[0];
  const fallbackPath = `res/logos/channel_logo_${baseId}.svg`;

  const img = document.createElement('img');
  img.className = 'channel-logo-img';
  img.alt = channel.name;
  img.src = primaryPath;

  let triedBaseFallback = false;
  img.onerror = () => {
    if (!triedBaseFallback && fallbackPath !== primaryPath) {
      triedBaseFallback = true;
      img.src = fallbackPath;
    } else {
      logoBox.innerHTML = `<span class="channel-logo-badge" style="background:${accentColor}">${channel.name}</span>`;
    }
  };

  logoBox.appendChild(img);
  return logoBox;
}

function renderChannelGrid() {
  const grid = document.getElementById('channel-grid');
  grid.innerHTML = '';

  const visibleChannels = getOrderedChannels().filter((ch) => !hiddenChannelIds.has(ch.id));

  visibleChannels.forEach((channel) => {
    const card = document.createElement('div');
    card.className = 'channel-card focusable';
    card.tabIndex = 0;
    card.dataset.channelId = channel.id;

    const accentColor = channel.color || '#4da3ff';
    card.style.borderLeft = `10px solid ${accentColor}`;

    const leftCol = document.createElement('div');
    leftCol.className = 'channel-left';
    leftCol.appendChild(createLogoElement(channel));

    const nameEl = document.createElement('div');
    nameEl.className = 'channel-name';
    nameEl.textContent = channel.name;
    leftCol.appendChild(nameEl);

    const rightCol = document.createElement('div');
    rightCol.className = 'channel-right';
    rightCol.innerHTML = `
      <div class="epg-time" id="epg-time-${channel.id}">Live</div>
      <div class="epg-title" id="epg-title-${channel.id}">${channel.subtitle || 'Programm wird geladen...'}</div>
      <div class="epg-subtitle" id="epg-sub-${channel.id}"></div>
      <div class="epg-progress-track">
        <div class="epg-progress-fill" id="epg-prog-${channel.id}"></div>
      </div>
    `;

    card.appendChild(leftCol);
    card.appendChild(rightCol);
    card.addEventListener('click', () => playStream(channel.stream_url, channel.name, true, null, channel));
    grid.appendChild(card);

    if (epgCache[channel.id]) {
      applyEpgToCard(channel.id, epgCache[channel.id]);
    }
  });

  updateFocusables();
}

// 2. EPG vom Zapp-Backend laden
function formatClockTime(isoString) {
  if (!isoString) return '';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

function calculateProgressPercent(startIso, endIso) {
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  const now = Date.now();
  if (!start || !end || end <= start) return 0;
  return Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100));
}

async function fetchChannelEpg(channelId) {
  try {
    const res = await fetch(`${ZAPP_EPG_BASE_URL}${encodeURIComponent(channelId)}`);
    if (!res.ok) return null;
    const data = await res.json();
    const show = Array.isArray(data.shows) && data.shows.length > 0 ? data.shows[0] : null;
    if (show) {
      epgCache[channelId] = show;
      applyEpgToCard(channelId, show);
    }
    return show;
  } catch (e) {
    return null;
  }
}

function applyEpgToCard(channelId, show) {
  const timeEl = document.getElementById(`epg-time-${channelId}`);
  const titleEl = document.getElementById(`epg-title-${channelId}`);
  const subEl = document.getElementById(`epg-sub-${channelId}`);
  const progEl = document.getElementById(`epg-prog-${channelId}`);

  if (!timeEl || !titleEl) return;

  const startStr = formatClockTime(show.startTime);
  const endStr = formatClockTime(show.endTime);
  timeEl.textContent = startStr && endStr ? `${startStr} – ${endStr}` : 'Live';
  titleEl.textContent = show.title || 'Laufende Sendung';
  if (subEl) subEl.textContent = show.subtitle || '';
  if (progEl) {
    progEl.style.width = `${calculateProgressPercent(show.startTime, show.endTime).toFixed(1)}%`;
  }
}

async function refreshAllEpgData() {
  const visibleChannels = getOrderedChannels().filter((ch) => !hiddenChannelIds.has(ch.id));
  await Promise.all(visibleChannels.map((ch) => fetchChannelEpg(ch.id)));
}

// 3. Einstellungen (Spalten & Senderreihenfolge)
function setupSettingsView() {
  document.querySelectorAll('.col-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cols = parseInt(btn.dataset.cols, 10);
      applyGridColumns(cols);
      saveUserPreferences();
      renderChannelGrid();
    });
  });

  const resetBtn = document.getElementById('reset-channels-btn');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      channelOrder = allChannels.map((c) => c.id);
      hiddenChannelIds.clear();
      saveUserPreferences();
      renderChannelGrid();
      renderSettingsChannelList();
      updateFocusables();
    });
  }
}

function renderSettingsChannelList() {
  const list = document.getElementById('settings-channel-list');
  if (!list) return;
  list.innerHTML = '';

  const ordered = getOrderedChannels();
  ordered.forEach((channel, idx) => {
    const isHidden = hiddenChannelIds.has(channel.id);
    const row = document.createElement('div');
    row.className = `settings-channel-row${isHidden ? ' is-hidden' : ''}`;

    const info = document.createElement('div');
    info.className = 'settings-channel-info';
    info.innerHTML = `
      <span class="settings-color-dot" style="background:${channel.color || '#4da3ff'}"></span>
      <span>${idx + 1}. ${channel.name}</span>
    `;

    const actions = document.createElement('div');
    actions.className = 'settings-actions';

    const upBtn = document.createElement('button');
    upBtn.className = 'order-btn focusable';
    upBtn.textContent = '▲ Hoch';
    upBtn.disabled = idx === 0;
    upBtn.addEventListener('click', () => moveChannel(idx, -1));

    const downBtn = document.createElement('button');
    downBtn.className = 'order-btn focusable';
    downBtn.textContent = '▼ Runter';
    downBtn.disabled = idx === ordered.length - 1;
    downBtn.addEventListener('click', () => moveChannel(idx, 1));

    const visBtn = document.createElement('button');
    visBtn.className = `toggle-vis-btn focusable${!isHidden ? ' visible' : ''}`;
    visBtn.textContent = isHidden ? 'Ausgeblendet' : 'Sichtbar';
    visBtn.addEventListener('click', () => toggleChannelVisibility(channel.id));

    actions.appendChild(upBtn);
    actions.appendChild(downBtn);
    actions.appendChild(visBtn);

    row.appendChild(info);
    row.appendChild(actions);
    list.appendChild(row);
  });
}

function moveChannel(index, delta) {
  const orderedIds = getOrderedChannels().map((c) => c.id);
  const targetIndex = index + delta;
  if (targetIndex < 0 || targetIndex >= orderedIds.length) return;

  const [moved] = orderedIds.splice(index, 1);
  orderedIds.splice(targetIndex, 0, moved);
  channelOrder = orderedIds;

  saveUserPreferences();
  renderChannelGrid();
  renderSettingsChannelList();
}

function toggleChannelVisibility(channelId) {
  if (hiddenChannelIds.has(channelId)) {
    hiddenChannelIds.delete(channelId);
  } else {
    hiddenChannelIds.add(channelId);
  }
  saveUserPreferences();
  renderChannelGrid();
  renderSettingsChannelList();
}

// 4. MediathekViewWeb API Abfrage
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

        row.addEventListener('click', () =>
          playStream(videoUrl, `${item.channel}: ${item.title}`, false, item.url_subtitle || null, null)
        );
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

// 5. Untertitel & Player-EPG
function setupSubtitleToggle() {
  subtitleBtn.addEventListener('click', () => {
    subtitlesEnabled = !subtitlesEnabled;
    applySubtitleState();
    showHud();
  });
}

function clearExternalTracks() {
  Array.from(video.querySelectorAll('track')).forEach((t) => t.remove());
}

function applySubtitleState() {
  let hasSubtitles = false;

  if (hls && Array.isArray(hls.subtitleTracks) && hls.subtitleTracks.length > 0) {
    hasSubtitles = true;
    hls.subtitleTrack = subtitlesEnabled ? 0 : -1;
  }

  if (video.textTracks && video.textTracks.length > 0) {
    hasSubtitles = true;
    for (let i = 0; i < video.textTracks.length; i++) {
      video.textTracks[i].mode = subtitlesEnabled ? 'showing' : 'disabled';
    }
  }

  if (externalVttTrackUrl) {
    hasSubtitles = true;
  }

  if (!hasSubtitles) {
    subtitleBtn.textContent = 'UT: Keine';
    subtitleBtn.classList.remove('active');
    subtitleBtn.classList.add('disabled');
  } else if (subtitlesEnabled) {
    subtitleBtn.textContent = 'UT: An';
    subtitleBtn.classList.add('active');
    subtitleBtn.classList.remove('disabled');
  } else {
    subtitleBtn.textContent = 'UT: Aus';
    subtitleBtn.classList.remove('active', 'disabled');
  }
}

async function updatePlayerLiveEpg(channel) {
  if (!channel || playerOverlay.classList.contains('hidden')) return;
  const show = await fetchChannelEpg(channel.id);
  if (!show || !currentLiveChannel || currentLiveChannel.id !== channel.id) return;

  playerTitle.textContent = `${channel.name}: ${show.title || 'Live'}`;
  const startStr = formatClockTime(show.startTime);
  const endStr = formatClockTime(show.endTime);
  const timeRange = startStr && endStr ? `${startStr} – ${endStr}` : '';
  playerEpgInfo.textContent = [timeRange, show.subtitle].filter(Boolean).join(' • ');

  clearTimeout(playerEpgTimeout);
  if (show.endTime) {
    const endMs = new Date(show.endTime).getTime();
    const delay = Math.max(10000, endMs - Date.now() + 5000);
    playerEpgTimeout = setTimeout(() => {
      updatePlayerLiveEpg(channel);
      showHud();
    }, delay);
  }
}

// 6. Video-Player & Timeshift-Zeitleiste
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
      const windowLength = Math.max(1, liveEdge - start);
      const offsetBehindLive = Math.max(0, liveEdge - video.currentTime);

      // Links: maximale Rückspulzeit negativ
      timeLeftEl.textContent = `-${formatTime(windowLength)}`;

      // Rechts: rot LIVE oder negativer aktueller Versatz
      if (offsetBehindLive < 5) {
        timeRightEl.textContent = 'LIVE';
        timeRightEl.classList.add('is-live');
      } else {
        timeRightEl.textContent = `-${formatTime(offsetBehindLive)}`;
        timeRightEl.classList.remove('is-live');
      }

      const ratio = Math.min(1, Math.max(0, (video.currentTime - start) / windowLength));
      const pct = (ratio * 100).toFixed(2);
      progressFill.style.width = `${pct}%`;
      progressThumb.style.left = `${pct}%`;
    } else {
      timeLeftEl.textContent = '-00:00';
      timeRightEl.textContent = 'LIVE';
      timeRightEl.classList.add('is-live');
      progressFill.style.width = '100%';
      progressThumb.style.left = '100%';
    }
  } else {
    const duration = video.duration || 0;
    const current = video.currentTime || 0;
    timeLeftEl.textContent = formatTime(current);
    timeRightEl.textContent = formatTime(duration);
    timeRightEl.classList.remove('is-live');

    const pct = duration > 0 ? Math.min(100, (current / duration) * 100).toFixed(2) : 0;
    progressFill.style.width = `${pct}%`;
    progressThumb.style.left = `${pct}%`;
  }
}

function setupPlayerTimeline() {
  video.addEventListener('timeupdate', updateTimelineUI);
  video.addEventListener('progress', updateTimelineUI);
  video.addEventListener('seeking', updateTimelineUI);
  video.addEventListener('loadedmetadata', applySubtitleState);
}

function playStream(url, title, isLive = false, subtitleUrl = null, channelObj = null) {
  isCurrentStreamLive = isLive;
  currentLiveChannel = channelObj;
  externalVttTrackUrl = subtitleUrl;
  subtitlesEnabled = false;

  playerTitle.textContent = title;
  playerEpgInfo.textContent = '';
  playerOverlay.classList.remove('hidden');

  clearExternalTracks();
  if (subtitleUrl) {
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = 'Deutsch';
    track.srclang = 'de';
    track.src = subtitleUrl;
    video.appendChild(track);
  }

  applySubtitleState();
  updateTimelineUI();
  showHud();

  if (hls) {
    hls.destroy();
    hls = null;
  }

  if (url.includes('.m3u8') && typeof Hls !== 'undefined' && Hls.isSupported()) {
    hls = new Hls({
      liveSyncDurationCount: 3,
      enableWebVTT: true
    });
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      applySubtitleState();
      video.play();
    });
    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
      applySubtitleState();
    });
    hls.on(Hls.Events.ERROR, (event, data) => {
      if (data.fatal) {
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          playerEpgInfo.textContent = 'Stream-Fehler (Netzwerk / CORS im Desktop-Browser)';
          hls.startLoad();
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        }
      }
    });
  } else {
    video.src = url;
    video.play();
  }

  if (isLive && channelObj) {
    if (epgCache[channelObj.id]) {
      const cached = epgCache[channelObj.id];
      playerTitle.textContent = `${channelObj.name}: ${cached.title || 'Live'}`;
    }
    updatePlayerLiveEpg(channelObj);
  }
}

function stopStream() {
  clearTimeout(playerEpgTimeout);
  currentLiveChannel = null;
  video.pause();
  clearExternalTracks();
  video.removeAttribute('src');
  video.load();
  if (hls) {
    hls.destroy();
    hls = null;
  }
  playerOverlay.classList.add('hidden');
}

function showHud() {
  playerHud.classList.remove('fade');
  clearTimeout(hudTimeout);
  hudTimeout = setTimeout(() => playerHud.classList.add('fade'), 4500);
}

// 7. Tab-Wechsel & 2D-Raster-Navigation
function setupNavigation() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));

      btn.classList.add('active');
      document.getElementById(`view-${btn.dataset.tab}`).classList.add('active');
      updateFocusables();
    });
  });
}

function getVisibleFocusables() {
  return Array.from(document.querySelectorAll('.focusable')).filter(
    (el) => el.offsetParent !== null && !el.disabled
  );
}

function updateFocusables() {
  const items = getVisibleFocusables();
  if (items.length > 0 && !items.includes(document.activeElement)) {
    items[0].focus();
  }
}

function findNext2DElement(current, direction) {
  const allItems = getVisibleFocusables();
  const items = allItems.filter((el) => el !== current);

  // Von der Seitenleiste mit Pfeil-Rechts direkt in den aktiven Inhaltsbereich
  if (direction === 'ArrowRight' && current.closest('#sidebar')) {
    const contentItems = items.filter((el) => el.closest('#content'));
    if (contentItems.length === 0) return null;

    const cRect = current.getBoundingClientRect();
    const cCenterY = cRect.top + cRect.height / 2;
    let best = contentItems[0];
    let bestScore = Infinity;

    contentItems.forEach((el) => {
      const r = el.getBoundingClientRect();
      const score = r.left + Math.abs(r.top + r.height / 2 - cCenterY) * 0.5;
      if (score < bestScore) {
        bestScore = score;
        best = el;
      }
    });
    return best;
  }

  const cRect = current.getBoundingClientRect();
  const cCenterX = cRect.left + cRect.width / 2;
  const cCenterY = cRect.top + cRect.height / 2;

  let bestCandidate = null;
  let bestScore = Infinity;

  items.forEach((el) => {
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

  if (!bestCandidate && direction === 'ArrowLeft' && !current.closest('#sidebar')) {
    bestCandidate = document.querySelector('#sidebar .nav-btn.active') || document.querySelector('#sidebar .nav-btn');
  }

  return bestCandidate;
}

document.addEventListener('keyup', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    seekHoldStartTime = 0;
  }
});

document.addEventListener('keydown', (e) => {
  // LG webOS Zurück-Taste (461) oder Escape/Backspace
  if (e.keyCode === 461 || e.key === 'Escape' || (e.key === 'Backspace' && document.activeElement.tagName !== 'INPUT')) {
    if (!playerOverlay.classList.contains('hidden')) {
      e.preventDefault();
      stopStream();
      updateFocusables();
    }
    return;
  }

  // Steuerung im Vollbild-Player
  if (!playerOverlay.classList.contains('hidden')) {
    showHud();
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      subtitleBtn.focus();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      subtitleBtn.blur();
    } else if (e.key === 'Enter' || e.keyCode === 13) {
      e.preventDefault();
      if (document.activeElement === subtitleBtn) {
        subtitleBtn.click();
      } else {
        video.paused ? video.play() : video.pause();
      }
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      if (!e.repeat || seekHoldStartTime === 0) {
        seekHoldStartTime = Date.now();
      }
      const heldMs = Date.now() - seekHoldStartTime;
      const step = heldMs >= 2000 ? 60 : 15;
      video.currentTime += e.key === 'ArrowRight' ? step : -step;
      updateTimelineUI();
    }
    return;
  }

  // Enter / OK-Taste auf fokussierten Elementen (inkl. div-Karten)
  if ((e.key === 'Enter' || e.keyCode === 13) && document.activeElement) {
    if (document.activeElement.tagName !== 'INPUT') {
      e.preventDefault();
      document.activeElement.click();
      return;
    }
  }

  // 2D-Navigation
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
    if (document.activeElement && document.activeElement.tagName === 'INPUT' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      return;
    }
    e.preventDefault();
    const nextEl = findNext2DElement(document.activeElement || getVisibleFocusables()[0], e.key);
    if (nextEl) {
      nextEl.focus();
      nextEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }
});
