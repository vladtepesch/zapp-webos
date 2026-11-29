const ZAPP_CHANNELS_URL = 'https://' + 'raw.githubusercontent.com/mediathekview/zapp/main/app/src/main/res/raw/channels.json';
const ZAPP_EPG_BASE_URL = 'https://' + 'api.zapp.mediathekview.de/v1/shows/';
const MEDIATHEK_API_URL = 'https://' + 'mediathekviewweb.de/api/query';

const STORAGE_KEYS = {
  COLS: 'zapp_webos_cols',
  ORDER: 'zapp_webos_channel_order',
  HIDDEN: 'zapp_webos_channel_hidden'
};

let hls = null;
let hudTimeout = null;
let isCurrentStreamLive = false;
let fixedRewindWindow = 0;

let rawChannels = [];
let channelOrder = [];
let hiddenChannels = new Set();
let gridColumns = 2;

let currentChannelId = null;
let currentShowData = null;
let playerEpgTimer = null;
let epgRefreshInterval = null;

let subtitlesEnabled = false;
let seekHoldStartTime = 0;
let lastSeekDirection = null;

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
const progressFillShow = document.getElementById('progress-fill-show');
const progressShowHighlight = document.getElementById('progress-show-highlight');
const progressShowMarker = document.getElementById('progress-show-marker');
const progressThumb = document.getElementById('progress-thumb');

document.addEventListener('DOMContentLoaded', () => {
  loadSettingsFromStorage();
  setupNavigation();
  setupSettingsUI();
  setupMediathekSearch();
  setupSubtitleToggle();
  setupPlayerTimeline();
  loadChannels();
  updateFocusables();
});

// 1. Einstellungen (Spalten & Sortierung)
function loadSettingsFromStorage() {
  const savedCols = parseInt(localStorage.getItem(STORAGE_KEYS.COLS), 10);
  if ([1, 2, 3, 4].includes(savedCols)) {
    gridColumns = savedCols;
  }

  try {
    const savedOrder = JSON.parse(localStorage.getItem(STORAGE_KEYS.ORDER));
    if (Array.isArray(savedOrder)) channelOrder = savedOrder;
  } catch (e) {}

  try {
    const savedHidden = JSON.parse(localStorage.getItem(STORAGE_KEYS.HIDDEN));
    if (Array.isArray(savedHidden)) hiddenChannels = new Set(savedHidden);
  } catch (e) {}
}

function saveSettingsToStorage() {
  localStorage.setItem(STORAGE_KEYS.COLS, String(gridColumns));
  localStorage.setItem(STORAGE_KEYS.ORDER, JSON.stringify(channelOrder));
  localStorage.setItem(STORAGE_KEYS.HIDDEN, JSON.stringify(Array.from(hiddenChannels)));
}

function applyGridColumns() {
  const grid = document.getElementById('channel-grid');
  grid.classList.remove('cols-1', 'cols-2', 'cols-3', 'cols-4');
  grid.classList.add('cols-' + gridColumns);

  document.querySelectorAll('.col-btn').forEach((btn) => {
    btn.classList.toggle('active', parseInt(btn.dataset.cols, 10) === gridColumns);
  });
}

function getOrderedChannels(includeHidden = false) {
  const map = new Map(rawChannels.map((c) => [c.id, c]));
  const ordered = [];

  channelOrder.forEach((id) => {
    if (map.has(id)) {
      ordered.push(map.get(id));
      map.delete(id);
    }
  });
  map.forEach((ch) => ordered.push(ch));

  return includeHidden ? ordered : ordered.filter((ch) => !hiddenChannels.has(ch.id));
}

function setupSettingsUI() {
  applyGridColumns();

  document.querySelectorAll('.col-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      gridColumns = parseInt(btn.dataset.cols, 10);
      applyGridColumns();
      saveSettingsToStorage();
    });
  });

  document.getElementById('reset-channels-btn').addEventListener('click', () => {
    channelOrder = rawChannels.map((c) => c.id);
    hiddenChannels.clear();
    saveSettingsToStorage();
    renderChannelGrid();
    renderSettingsChannelList();
    updateFocusables();
  });
}

function renderSettingsChannelList() {
  const container = document.getElementById('settings-channel-list');
  container.innerHTML = '';

  const ordered = getOrderedChannels(true);
  channelOrder = ordered.map((c) => c.id);

  ordered.forEach((ch, index) => {
    const isHidden = hiddenChannels.has(ch.id);
    const row = document.createElement('div');
    row.className = 'settings-row' + (isHidden ? ' is-hidden' : '');

    row.innerHTML = `
      <span class="settings-channel-name">${index + 1}. ${ch.name}</span>
      <div class="settings-controls">
        <button class="mini-btn move-up focusable" data-id="${ch.id}">▲ Hoch</button>
        <button class="mini-btn move-down focusable" data-id="${ch.id}">▼ Runter</button>
        <button class="mini-btn toggle-vis focusable ${isHidden ? '' : 'visible'}" data-id="${ch.id}">
          ${isHidden ? 'Ausgeblendet' : 'Sichtbar'}
        </button>
      </div>
    `;

    row.querySelector('.move-up').addEventListener('click', (e) => {
      if (index > 0) {
        const tmp = channelOrder[index - 1];
        channelOrder[index - 1] = channelOrder[index];
        channelOrder[index] = tmp;
        saveSettingsToStorage();
        renderChannelGrid();
        renderSettingsChannelList();
        const target = container.querySelectorAll('.move-up')[index - 1];
        if (target) target.focus();
      }
    });

    row.querySelector('.move-down').addEventListener('click', () => {
      if (index < channelOrder.length - 1) {
        const tmp = channelOrder[index + 1];
        channelOrder[index + 1] = channelOrder[index];
        channelOrder[index] = tmp;
        saveSettingsToStorage();
        renderChannelGrid();
        renderSettingsChannelList();
        const target = container.querySelectorAll('.move-down')[index + 1];
        if (target) target.focus();
      }
    });

    row.querySelector('.toggle-vis').addEventListener('click', () => {
      if (hiddenChannels.has(ch.id)) {
        hiddenChannels.delete(ch.id);
      } else {
        hiddenChannels.add(ch.id);
      }
      saveSettingsToStorage();
      renderChannelGrid();
      renderSettingsChannelList();
      const target = container.querySelectorAll('.toggle-vis')[index];
      if (target) target.focus();
    });

    container.appendChild(row);
  });
}

// 2. Senderliste & lokale SVG-Logos aus res/logos/
async function loadChannels() {
  const grid = document.getElementById('channel-grid');
  try {
    const response = await fetch(ZAPP_CHANNELS_URL);
    const channels = await response.json();
    rawChannels = channels.filter((c) => Boolean(c.stream_url));

    renderChannelGrid();
    renderSettingsChannelList();
    updateFocusables();

    if (epgRefreshInterval) clearInterval(epgRefreshInterval);
    epgRefreshInterval = setInterval(refreshAllChannelEpg, 120000);
  } catch (err) {
    grid.innerHTML = 'Fehler beim Laden der Senderliste. Bitte Internetverbindung prüfen.';
  }
}

function buildChannelLogoElement(channel, accentColor) {
  const logoBox = document.createElement('div');
  logoBox.className = 'channel-logo-box';

  const primaryPath = 'res/logos/channel_logo_' + channel.id + '.svg';
  const baseId = channel.id.split('_')[0];
  const fallbackPath = baseId !== channel.id ? 'res/logos/channel_logo_' + baseId + '.svg' : null;

  const img = document.createElement('img');
  img.className = 'channel-logo-img';
  img.alt = channel.name;
  img.src = primaryPath;

  let triedFallback = false;
  img.onerror = () => {
    if (!triedFallback && fallbackPath) {
      triedFallback = true;
      img.src = fallbackPath;
    } else {
      logoBox.innerHTML = '<span class="channel-logo-badge" style="background:' + accentColor + '">' + channel.name + '</span>';
    }
  };

  logoBox.appendChild(img);
  return logoBox;
}

function renderChannelGrid() {
  const grid = document.getElementById('channel-grid');
  grid.innerHTML = '';
  applyGridColumns();

  const visibleChannels = getOrderedChannels(false);
  visibleChannels.forEach((channel) => {
    const card = document.createElement('div');
    card.className = 'channel-card focusable';
    card.tabIndex = 0;
    card.dataset.channelId = channel.id;

    const accentColor = channel.color || '#4da3ff';
    card.style.borderLeft = '10px solid ' + accentColor;

    const leftCol = document.createElement('div');
    leftCol.className = 'channel-left';
    leftCol.appendChild(buildChannelLogoElement(channel, accentColor));

    const nameEl = document.createElement('div');
    nameEl.className = 'channel-name';
    nameEl.textContent = channel.name;
    leftCol.appendChild(nameEl);

    const rightCol = document.createElement('div');
    rightCol.className = 'channel-right';
    rightCol.innerHTML = `
      <div>
        <div class="epg-time" id="epg-time-${channel.id}">Live-Stream</div>
        <div class="epg-title" id="epg-title-${channel.id}">${channel.subtitle || channel.name}</div>
        <div class="epg-subtitle" id="epg-sub-${channel.id}"></div>
      </div>
      <div class="epg-progress-bar">
        <div class="epg-progress-fill" id="epg-prog-${channel.id}" style="background:${accentColor}"></div>
      </div>
    `;

    card.appendChild(leftCol);
    card.appendChild(rightCol);
    card.addEventListener('click', () => playStream(channel.stream_url, channel.name, true, channel.id));
    grid.appendChild(card);

    loadChannelEpg(channel.id);
  });
}

// 3. EPG-Programminfos (Zapp-Backend)
function formatClockTime(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

async function fetchChannelShow(channelId) {
  try {
    const res = await fetch(ZAPP_EPG_BASE_URL + encodeURIComponent(channelId));
    if (!res.ok) return null;
    const data = await res.json();
    const shows = data.shows || data;
    return Array.isArray(shows) ? shows[0] : shows;
  } catch (e) {
    return null;
  }
}

async function loadChannelEpg(channelId) {
  const show = await fetchChannelShow(channelId);
  if (!show) return;

  const timeEl = document.getElementById('epg-time-' + channelId);
  const titleEl = document.getElementById('epg-title-' + channelId);
  const subEl = document.getElementById('epg-sub-' + channelId);
  const progEl = document.getElementById('epg-prog-' + channelId);

  if (timeEl && show.startTime && show.endTime) {
    timeEl.textContent = formatClockTime(show.startTime) + ' – ' + formatClockTime(show.endTime);
  }
  if (titleEl && show.title) {
    titleEl.textContent = show.title;
  }
  if (subEl) {
    subEl.textContent = show.subtitle || '';
  }
  if (progEl && show.startTime && show.endTime) {
    const startMs = new Date(show.startTime).getTime();
    const endMs = new Date(show.endTime).getTime();
    const nowMs = Date.now();
    const pct = endMs > startMs ? Math.min(100, Math.max(0, ((nowMs - startMs) / (endMs - startMs)) * 100)) : 0;
    progEl.style.width = pct.toFixed(1) + '%';
  }
}

function refreshAllChannelEpg() {
  getOrderedChannels(false).forEach((ch) => loadChannelEpg(ch.id));
}

async function updatePlayerLiveEpg(channelId, channelName) {
  if (!channelId || !isCurrentStreamLive) return;
  const show = await fetchChannelShow(channelId);
  if (!show || currentChannelId !== channelId) return;

  currentShowData = show;
  playerTitle.textContent = show.title ? channelName + ': ' + show.title : channelName;

  const timeStr = (show.startTime && show.endTime)
    ? formatClockTime(show.startTime) + ' – ' + formatClockTime(show.endTime)
    : '';
  const subStr = show.subtitle ? ' • ' + show.subtitle : '';
  playerEpgInfo.textContent = timeStr + subStr;

  updateTimelineUI();
  showHud();

  if (playerEpgTimer) clearTimeout(playerEpgTimer);
  if (show.endTime) {
    const msUntilEnd = new Date(show.endTime).getTime() - Date.now() + 4000;
    if (msUntilEnd > 0 && msUntilEnd < 6 * 3600 * 1000) {
      playerEpgTimer = setTimeout(() => {
        updatePlayerLiveEpg(channelId, channelName);
        loadChannelEpg(channelId);
      }, msUntilEnd);
    }
  }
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

        row.addEventListener('click', () => {
          playStream(videoUrl, item.channel + ': ' + item.title, false, null, item.url_subtitle || null);
        });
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

// 5. Untertitel-Steuerung
function setupSubtitleToggle() {
  subtitleBtn.addEventListener('click', () => {
    const hasTracks = applySubtitleState(!subtitlesEnabled);
    if (!hasTracks) {
      subtitlesEnabled = false;
    }
    updateSubtitleButtonUI();
    showHud();
  });
}

function getAvailableTextTracks() {
  return Array.from(video.textTracks || []).filter(
    (t) => t.kind === 'subtitles' || t.kind === 'captions'
  );
}

function applySubtitleState(enable) {
  const tracks = getAvailableTextTracks();
  if (hls && Array.isArray(hls.subtitleTracks) && hls.subtitleTracks.length > 0) {
    subtitlesEnabled = enable;
    hls.subtitleTrack = enable ? 0 : -1;
    tracks.forEach((t, i) => {
      t.mode = (enable && i === 0) ? 'showing' : 'disabled';
    });
    return true;
  }

  if (tracks.length > 0) {
    subtitlesEnabled = enable;
    tracks.forEach((t, i) => {
      t.mode = (enable && i === 0) ? 'showing' : 'disabled';
    });
    return true;
  }

  return false;
}

function updateSubtitleButtonUI() {
  const hasHlsSubs = hls && Array.isArray(hls.subtitleTracks) && hls.subtitleTracks.length > 0;
  const hasNativeSubs = getAvailableTextTracks().length > 0;

  if (!hasHlsSubs && !hasNativeSubs) {
    subtitleBtn.textContent = 'UT: Keine';
    subtitleBtn.classList.remove('active');
    return;
  }

  if (subtitlesEnabled) {
    subtitleBtn.textContent = 'UT: An';
    subtitleBtn.classList.add('active');
  } else {
    subtitleBtn.textContent = 'UT: Aus';
    subtitleBtn.classList.remove('active');
  }
}

// 6. Video-Player & Positionsbalken (Konstanter Timeshift-Puffer + Zweifarbige Sendungsanzeige)
function formatTime(totalSeconds) {
  const sec = Math.max(0, Math.floor(Math.abs(totalSeconds)));
  const hours = Math.floor(sec / 3600);
  const minutes = Math.floor((sec % 3600) / 60);
  const seconds = sec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hours > 0 ? hours + ':' + pad(minutes) + ':' + pad(seconds) : pad(minutes) + ':' + pad(seconds);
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
      const effectiveStart = liveEdge - windowLength;
      const offsetBehindLive = Math.max(0, liveEdge - video.currentTime);

      // Links: feste maximale Rückspulzeit mit Minus
      timeLeftEl.textContent = '-' + formatTime(windowLength);

      // Rechts: rot LIVE oder negativer aktueller Versatz
      if (offsetBehindLive < 5) {
        timeRightEl.textContent = 'LIVE';
        timeRightEl.classList.add('is-live');
      } else {
        timeRightEl.textContent = '-' + formatTime(offsetBehindLive);
        timeRightEl.classList.remove('is-live');
      }

      const playRatio = Math.min(1, Math.max(0, (video.currentTime - effectiveStart) / windowLength));
      const playPct = playRatio * 100;

      // Gleitender Startpunkt der aktuellen Sendung im Timeshift-Puffer
      let showStartPct = null;
      if (currentShowData && currentShowData.startTime) {
        const showStartMs = new Date(currentShowData.startTime).getTime();
        if (!isNaN(showStartMs)) {
          const secondsSinceShowStart = (Date.now() - showStartMs) / 1000;
          const showStartRatio = 1 - (secondsSinceShowStart / windowLength);
          showStartPct = Math.min(100, Math.max(0, showStartRatio * 100));
        }
      }

      if (showStartPct !== null) {
        progressShowHighlight.style.display = 'block';
        progressShowHighlight.style.left = showStartPct.toFixed(2) + '%';
        progressShowHighlight.style.width = (100 - showStartPct).toFixed(2) + '%';

        progressShowMarker.style.display = 'block';
        progressShowMarker.style.left = showStartPct.toFixed(2) + '%';

        if (playPct > showStartPct) {
          progressFill.style.width = showStartPct.toFixed(2) + '%';
          progressFillShow.style.display = 'block';
          progressFillShow.style.left = showStartPct.toFixed(2) + '%';
          progressFillShow.style.width = (playPct - showStartPct).toFixed(2) + '%';
        } else {
          progressFill.style.width = playPct.toFixed(2) + '%';
          progressFillShow.style.display = 'none';
        }
      } else {
        progressShowHighlight.style.display = 'none';
        progressShowMarker.style.display = 'none';
        progressFillShow.style.display = 'none';
        progressFill.style.width = playPct.toFixed(2) + '%';
      }

      progressThumb.style.left = playPct.toFixed(2) + '%';
    } else {
      timeLeftEl.textContent = '-00:00';
      timeRightEl.textContent = 'LIVE';
      timeRightEl.classList.add('is-live');
      progressFill.style.width = '100%';
      progressFillShow.style.display = 'none';
      progressShowHighlight.style.display = 'none';
      progressShowMarker.style.display = 'none';
      progressThumb.style.left = '100%';
    }
  } else {
    progressShowHighlight.style.display = 'none';
    progressShowMarker.style.display = 'none';
    progressFillShow.style.display = 'none';

    const duration = video.duration || 0;
    const current = video.currentTime || 0;
    timeLeftEl.textContent = formatTime(current);
    timeRightEl.textContent = formatTime(duration);
    timeRightEl.classList.remove('is-live');

    const pct = duration > 0 ? Math.min(100, (current / duration) * 100).toFixed(2) : 0;
    progressFill.style.width = pct + '%';
    progressThumb.style.left = pct + '%';
  }
}

function setupPlayerTimeline() {
  video.addEventListener('timeupdate', updateTimelineUI);
  video.addEventListener('progress', updateTimelineUI);
  video.addEventListener('seeking', updateTimelineUI);
  video.addEventListener('loadedmetadata', () => {
    applySubtitleState(subtitlesEnabled);
    updateSubtitleButtonUI();
  });
}

function playStream(url, title, isLive = false, channelId = null, subtitleUrl = null) {
  isCurrentStreamLive = isLive;
  fixedRewindWindow = 0;
  currentChannelId = channelId;
  currentShowData = null;

  playerTitle.textContent = title;
  playerEpgInfo.textContent = '';
  playerOverlay.classList.remove('hidden');

  // Alte TextTracks bereinigen
  Array.from(video.querySelectorAll('track')).forEach((tr) => tr.remove());

  if (subtitleUrl) {
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = 'Deutsch';
    track.srclang = 'de';
    track.src = subtitleUrl;
    video.appendChild(track);
  }

  updateTimelineUI();
  updateSubtitleButtonUI();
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

    hls.on(Hls.Events.LEVEL_LOADED, (event, data) => {
      if (isCurrentStreamLive && fixedRewindWindow <= 0 && data.details && data.details.totalduration > 10) {
        fixedRewindWindow = Math.floor(data.details.totalduration);
        updateTimelineUI();
      }
    });

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      applySubtitleState(subtitlesEnabled);
      updateSubtitleButtonUI();
      video.play();
    });

    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
      applySubtitleState(subtitlesEnabled);
      updateSubtitleButtonUI();
    });
  } else {
    video.src = url;
    video.play();
  }

  if (isLive && channelId) {
    updatePlayerLiveEpg(channelId, title);
  }
}

function stopStream() {
  if (playerEpgTimer) {
    clearTimeout(playerEpgTimer);
    playerEpgTimer = null;
  }
  currentChannelId = null;
  currentShowData = null;
  fixedRewindWindow = 0;

  video.pause();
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
  hudTimeout = setTimeout(() => {
    playerHud.classList.add('fade');
    if (document.activeElement === subtitleBtn) {
      subtitleBtn.blur();
    }
  }, 4500);
}

// 7. Tab-Wechsel & 2D-Raster-Navigation für Fernbedienung
function setupNavigation() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));

      btn.classList.add('active');
      document.getElementById('view-' + btn.dataset.tab).classList.add('active');
      updateFocusables();
    });
  });
}

function getVisibleFocusables() {
  return Array.from(document.querySelectorAll('.focusable')).filter(
    (el) => el.offsetParent !== null && !el.closest('#player-overlay')
  );
}

function updateFocusables() {
  const items = getVisibleFocusables();
  if (items.length > 0 && !items.includes(document.activeElement)) {
    items[0].focus();
  }
}

function findNext2DElement(current, direction) {
  const items = getVisibleFocusables().filter((el) => el !== current);

  // Sonderfall: Von der linken Seitenleiste mit Pfeil-Rechts direkt in den Hauptbereich springen
  if (direction === 'ArrowRight' && current.closest('#sidebar')) {
    const contentItems = items.filter((el) => el.closest('#content'));
    if (contentItems.length > 0) {
      const cRect = current.getBoundingClientRect();
      const cCenterY = cRect.top + cRect.height / 2;
      contentItems.sort((a, b) => {
        const aRect = a.getBoundingClientRect();
        const bRect = b.getBoundingClientRect();
        return Math.abs((aRect.top + aRect.height / 2) - cCenterY) - Math.abs((bRect.top + bRect.height / 2) - cCenterY);
      });
      return contentItems[0];
    }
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

function seekVideoBy(deltaSeconds) {
  if (isCurrentStreamLive && video.seekable && video.seekable.length > 0) {
    const liveEdge = video.seekable.end(video.seekable.length - 1);
    const minTime = fixedRewindWindow > 0 ? Math.max(video.seekable.start(0), liveEdge - fixedRewindWindow) : video.seekable.start(0);
    video.currentTime = Math.min(liveEdge, Math.max(minTime, video.currentTime + deltaSeconds));
  } else {
    const maxTime = video.duration || Infinity;
    video.currentTime = Math.min(maxTime, Math.max(0, video.currentTime + deltaSeconds));
  }
  updateTimelineUI();
}

document.addEventListener('keyup', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    seekHoldStartTime = 0;
    lastSeekDirection = null;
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
    // Wenn HUD ausgeblendet ist: Beim ersten Richtungstastendruck NUR HUD einblenden
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && !isHudVisible()) {
      e.preventDefault();
      showHud();
      return;
    }

    showHud();

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      subtitleBtn.focus();
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (document.activeElement === subtitleBtn) subtitleBtn.blur();
      return;
    }

    if (e.key === 'Enter' || e.keyCode === 13) {
      e.preventDefault();
      if (document.activeElement === subtitleBtn) {
        subtitleBtn.click();
      } else {
        video.paused ? video.play() : video.pause();
      }
      return;
    }

    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const now = Date.now();
      if (!e.repeat || lastSeekDirection !== e.key) {
        seekHoldStartTime = now;
        lastSeekDirection = e.key;
      }
      const holdDuration = now - seekHoldStartTime;
      const step = holdDuration >= 2000 ? 60 : 15;
      seekVideoBy(e.key === 'ArrowRight' ? step : -step);
    }
    return;
  }

  // OK / Enter auf fokussierten Elementen auslösen
  if ((e.key === 'Enter' || e.keyCode === 13) && document.activeElement && document.activeElement.tagName !== 'INPUT') {
    e.preventDefault();
    document.activeElement.click();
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
      nextEl.focus();
      nextEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }
});
