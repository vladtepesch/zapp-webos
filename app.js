// const CHANNEL_INFOS = imported from './res/data/channels.js' via <script> in index.html

const ZAPP_EPG_BASE_URL = 'https://' + 'api.zapp.mediathekview.de/v1/shows/';
const MEDIATHEK_API_URL = 'https://' + 'mediathekviewweb.de/api/query';

const ZAPP_CHANNEL_URL_LIST = 'https://' + 'api.zapp.mediathekview.de/v1/channelInfoList';


const STORAGE_KEY_COLS = 'zapp_webos_columns';
const STORAGE_KEY_ORDER = 'zapp_webos_channel_order';
const STORAGE_KEY_HIDDEN = 'zapp_webos_hidden_channels';
const STORAGE_KEY_SUBTITLES = 'zapp_webos_subtitles_enabled';


let allChannels = [];
let epgCache = {};
let channelEpgRefreshTimers = new Map();
let hls = null;
let hudTimeout = null;
let epgRefreshTimer = null;
let isCurrentStreamLive = false;
let activeChannelId = null;
let activeChannelName = '';
let fixedRewindWindow = 0;
let seekHoldStartTime = null;
let subtitlesEnabled = localStorage.getItem(STORAGE_KEY_SUBTITLES) === 'true';

// DOM-Elemente
const video = document.getElementById('video-player');
const playerOverlay = document.getElementById('player-overlay');
const playerHud = document.getElementById('player-hud');
const playerTitle = document.getElementById('player-title');
const playerEpgInfo = document.getElementById('player-epg-info');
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
  loadChannels();
  setupNavigation();
  setupSettingsUI();
  setupMediathekSearch();
  setupPlayerTimeline();
  setupSubtitleButton();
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
      } else {
        logoBox.innerHTML = `<span class="channel-logo-badge" style="background:${accentColor}">${channel.name}</span>`;
      }
    };
    logoBox.appendChild(img);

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

  const resetBtn = document.getElementById('reset-settings-btn');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      localStorage.removeItem(STORAGE_KEY_COLS);
      localStorage.removeItem(STORAGE_KEY_ORDER);
      localStorage.removeItem(STORAGE_KEY_HIDDEN);
      applySavedColumnSetting();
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

    const info = document.createElement('div');
    info.className = 'order-row-info';
    info.innerHTML = `<span class="order-row-index">${idx + 1}.</span><span>${channel.name}</span>`;

    const actions = document.createElement('div');
    actions.className = 'order-row-actions';

    const upBtn = document.createElement('button');
    upBtn.className = 'order-btn focusable';
    upBtn.dataset.action = `up-${channel.id}`;
    upBtn.textContent = '▲ Hoch';
    upBtn.addEventListener('click', () => moveChannel(idx, -1, `up-${channel.id}`));

    const downBtn = document.createElement('button');
    downBtn.className = 'order-btn focusable';
    downBtn.dataset.action = `down-${channel.id}`;
    downBtn.textContent = '▼ Runter';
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

function setupSubtitleButton() {
  subtitleBtn.addEventListener('click', () => {
    subtitlesEnabled = !subtitlesEnabled;
    localStorage.setItem(STORAGE_KEY_SUBTITLES, String(subtitlesEnabled));
    applySubtitleState();
    showHud();
  });
}

function applySubtitleState() {
  if (hls) {
    hls.subtitleDisplay = subtitlesEnabled;
    if (hls.subtitleTracks && hls.subtitleTracks.length > 0) {
      hls.subtitleTrack = subtitlesEnabled ? 0 : -1;
      subtitleBtn.textContent = subtitlesEnabled ? 'UT: An' : 'UT: Aus';
      subtitleBtn.classList.toggle('active', subtitlesEnabled);
      return;
    }
  }

  const tracks = video.textTracks;
  if (tracks && tracks.length > 0) {
    for (let i = 0; i < tracks.length; i++) {
      tracks[i].mode = subtitlesEnabled ? 'showing' : 'hidden';
    }
    subtitleBtn.textContent = subtitlesEnabled ? 'UT: An' : 'UT: Aus';
    subtitleBtn.classList.toggle('active', subtitlesEnabled);
  } else {
    subtitleBtn.textContent = 'UT: Keine';
    subtitleBtn.classList.remove('active');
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
  isCurrentStreamLive = isLive;
  activeChannelId = channelId;
  activeChannelName = title;
  fixedRewindWindow = 0;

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

  if (externalSubtitleUrl) {
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = 'Deutsch';
    track.srclang = 'de';
    track.src = externalSubtitleUrl;
    video.appendChild(track);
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
      applySubtitleState();
      video.play();
    });
    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
      applySubtitleState();
    });
  } else {
    video.src = url;
    video.addEventListener('loadedmetadata', applySubtitleState, { once: true });
    video.play();
  }

  if (isLive && channelId) {
    updatePlayerEpg(channelId);
  }
}

function stopStream() {
  clearTimeout(epgRefreshTimer);
  activeChannelId = null;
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

// 4. Tab-Wechsel & 2D-Raster-Navigation für Fernbedienung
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
    (el) => el.offsetParent !== null
  );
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
    seekHoldStartTime = null;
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
    const isDirectionKey = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key);

    // Wenn HUD ausgeblendet ist: Richtungstaste blendet nur HUD ein
    if (isDirectionKey && !isHudVisible()) {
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
      if (document.activeElement === subtitleBtn) {
        subtitleBtn.blur();
      }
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
