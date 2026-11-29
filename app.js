const ZAPP_CHANNELS_URL = 'https://' + 'raw.githubusercontent.com/mediathekview/zapp/main/app/src/main/res/raw/channels.json';
const ZAPP_SHOWS_API = 'https://' + 'api.zapp.mediathekview.de/v1/shows/';
const MEDIATHEK_API_URL = 'https://' + 'mediathekviewweb.de/api/query';

const STORAGE_KEYS = {
  COLS: 'zapp_webos_cols',
  ORDER: 'zapp_webos_order',
  HIDDEN: 'zapp_webos_hidden'
};

let allChannels = [];
let epgCache = {};
let hls = null;
let hudTimeout = null;
let epgRefreshTimer = null;
let isCurrentStreamLive = false;
let currentChannelId = null;
let currentChannelName = '';
let fixedRewindWindow = 0;
let subtitlesEnabled = false;
let seekHoldStartTime = null;
let seekDirection = null;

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
  applyGridColumns(getSavedColumns());
  loadChannels();
  setupNavigation();
  setupSettings();
  setupMediathekSearch();
  setupSubtitleButton();
  setupPlayerTimeline();
  updateFocusables();

  // EPG auf den Kacheln alle 60 Sekunden aktualisieren
  setInterval(refreshAllChannelEpg, 60000);
});

// Einstellungen: Speicher-Helfer
function getSavedColumns() {
  return parseInt(localStorage.getItem(STORAGE_KEYS.COLS) || '2', 10);
}

function getSavedOrder() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.ORDER) || '[]');
  } catch (e) {
    return [];
  }
}

function getHiddenChannels() {
  try {
    return new Set(JSON.parse(localStorage.getItem(STORAGE_KEYS.HIDDEN) || '[]'));
  } catch (e) {
    return new Set();
  }
}

function applyGridColumns(cols) {
  const grid = document.getElementById('channel-grid');
  grid.classList.remove('cols-1', 'cols-2', 'cols-3', 'cols-4');
  grid.classList.add(`cols-${cols}`);

  document.querySelectorAll('.col-btn').forEach((btn) => {
    btn.classList.toggle('active', parseInt(btn.dataset.cols, 10) === cols);
  });
}

function getOrderedChannels() {
  const savedOrder = getSavedOrder();
  if (!savedOrder.length) return [...allChannels];

  const map = new Map(allChannels.map((c) => [c.id, c]));
  const ordered = [];
  savedOrder.forEach((id) => {
    if (map.has(id)) {
      ordered.push(map.get(id));
      map.delete(id);
    }
  });
  map.forEach((c) => ordered.push(c));
  return ordered;
}

// 1. Senderliste laden & Kacheln rendern
async function loadChannels() {
  const grid = document.getElementById('channel-grid');
  try {
    const response = await fetch(ZAPP_CHANNELS_URL);
    const rawChannels = await response.json();
    allChannels = rawChannels.filter((c) => Boolean(c.stream_url));

    renderChannelGrid();
    renderSettingsChannelList();
    refreshAllChannelEpg();
  } catch (err) {
    grid.innerHTML = 'Fehler beim Laden der Senderliste. Bitte Internetverbindung prüfen.';
  }
}

function renderChannelGrid() {
  const grid = document.getElementById('channel-grid');
  const hidden = getHiddenChannels();
  const ordered = getOrderedChannels().filter((c) => !hidden.has(c.id));

  grid.innerHTML = '';

  ordered.forEach((channel) => {
    const card = document.createElement('div');
    card.className = 'channel-card focusable';
    card.tabIndex = 0;
    card.dataset.channelId = channel.id;

    const accentColor = channel.color || '#4da3ff';
    card.style.borderLeft = `10px solid ${accentColor}`;

    // Linke Seite: Logo + Sendername
    const left = document.createElement('div');
    left.className = 'channel-left';

    const logoBox = document.createElement('div');
    logoBox.className = 'channel-logo-box';

    const img = document.createElement('img');
    img.className = 'channel-logo-img';
    img.alt = channel.name;
    img.src = `res/logos/channel_logo_${channel.id}.svg`;

    const baseId = channel.id.split('_')[0];
    img.onerror = () => {
      if (baseId !== channel.id && !img.dataset.triedBase) {
        img.dataset.triedBase = '1';
        img.src = `res/logos/channel_logo_${baseId}.svg`;
      } else {
        logoBox.innerHTML = `<span class="channel-logo-badge" style="background:${accentColor}">${channel.name}</span>`;
      }
    };
    logoBox.appendChild(img);

    const nameEl = document.createElement('div');
    nameEl.className = 'channel-name';
    nameEl.textContent = channel.name;

    left.appendChild(logoBox);
    left.appendChild(nameEl);

    // Rechte Seite: Aktuelle Sendung + Fortschrittsbalken
    const right = document.createElement('div');
    right.className = 'channel-right';
    right.innerHTML = `
      <div>
        <div class="epg-time" id="epg-time-${channel.id}">Live-Stream</div>
        <div class="epg-title" id="epg-title-${channel.id}">${channel.subtitle || channel.name}</div>
        <div class="epg-sub" id="epg-sub-${channel.id}"></div>
      </div>
      <div class="epg-progress-track">
        <div class="epg-progress-fill" id="epg-prog-${channel.id}"></div>
      </div>
    `;

    card.appendChild(left);
    card.appendChild(right);
    card.addEventListener('click', () => playStream(channel.stream_url, channel.name, true, channel.id));
    grid.appendChild(card);

    if (epgCache[channel.id]) {
      applyEpgToCard(channel.id, epgCache[channel.id]);
    }
  });

  updateFocusables();
}

// EPG für alle sichtbaren Sender abrufen
async function refreshAllChannelEpg() {
  const hidden = getHiddenChannels();
  const visibleChannels = getOrderedChannels().filter((c) => !hidden.has(c.id));

  for (const ch of visibleChannels) {
    fetchChannelEpg(ch.id).then((show) => {
      if (show) {
        epgCache[ch.id] = show;
        applyEpgToCard(ch.id, show);
      }
    });
  }
}

async function fetchChannelEpg(channelId) {
  try {
    const res = await fetch(`${ZAPP_SHOWS_API}${encodeURIComponent(channelId)}`);
    if (!res.ok) return null;
    const data = await res.json();
    const shows = data.shows || [];
    return shows.length > 0 ? shows[0] : null;
  } catch (e) {
    return null;
  }
}

function formatClock(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

function applyEpgToCard(channelId, show) {
  const timeEl = document.getElementById(`epg-time-${channelId}`);
  const titleEl = document.getElementById(`epg-title-${channelId}`);
  const subEl = document.getElementById(`epg-sub-${channelId}`);
  const progEl = document.getElementById(`epg-prog-${channelId}`);
  if (!timeEl || !titleEl) return;

  const startStr = formatClock(show.startTime);
  const endStr = formatClock(show.endTime);
  timeEl.textContent = startStr && endStr ? `${startStr} – ${endStr}` : 'Live';
  titleEl.textContent = show.title || 'Live-Sendung';
  if (subEl) subEl.textContent = show.subtitle || '';

  if (progEl && show.startTime && show.endTime) {
    const startMs = new Date(show.startTime).getTime();
    const endMs = new Date(show.endTime).getTime();
    const nowMs = Date.now();
    const total = Math.max(1, endMs - startMs);
    const pct = Math.min(100, Math.max(0, ((nowMs - startMs) / total) * 100));
    progEl.style.width = `${pct.toFixed(1)}%`;
  }
}

// Einstellungs-UI
function setupSettings() {
  document.querySelectorAll('.col-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cols = parseInt(btn.dataset.cols, 10);
      localStorage.setItem(STORAGE_KEYS.COLS, String(cols));
      applyGridColumns(cols);
    });
  });

  document.getElementById('reset-channels-btn').addEventListener('click', () => {
    localStorage.removeItem(STORAGE_KEYS.ORDER);
    localStorage.removeItem(STORAGE_KEYS.HIDDEN);
    renderChannelGrid();
    renderSettingsChannelList();
    refreshAllChannelEpg();
  });
}

function renderSettingsChannelList() {
  const container = document.getElementById('settings-channel-list');
  if (!container) return;

  const ordered = getOrderedChannels();
  const hidden = getHiddenChannels();
  container.innerHTML = '';

  ordered.forEach((ch, index) => {
    const isHidden = hidden.has(ch.id);
    const row = document.createElement('div');
    row.className = `settings-channel-row${isHidden ? ' is-hidden' : ''}`;

    const title = document.createElement('span');
    title.className = 'settings-channel-title';
    title.textContent = `${index + 1}. ${ch.name}`;

    const actions = document.createElement('div');
    actions.className = 'settings-row-actions';

    const upBtn = document.createElement('button');
    upBtn.className = 'mini-btn focusable';
    upBtn.textContent = '▲ Hoch';
    upBtn.addEventListener('click', () => moveChannelOrder(ch.id, -1));

    const downBtn = document.createElement('button');
    downBtn.className = 'mini-btn focusable';
    downBtn.textContent = '▼ Runter';
    downBtn.addEventListener('click', () => moveChannelOrder(ch.id, 1));

    const visBtn = document.createElement('button');
    visBtn.className = `mini-btn focusable${isHidden ? ' vis-off' : ''}`;
    visBtn.textContent = isHidden ? 'Ausgeblendet' : 'Sichtbar';
    visBtn.addEventListener('click', () => toggleChannelVisibility(ch.id));

    actions.appendChild(upBtn);
    actions.appendChild(downBtn);
    actions.appendChild(visBtn);

    row.appendChild(title);
    row.appendChild(actions);
    container.appendChild(row);
  });
}

function moveChannelOrder(channelId, delta) {
  const orderedIds = getOrderedChannels().map((c) => c.id);
  const idx = orderedIds.indexOf(channelId);
  const targetIdx = idx + delta;
  if (idx === -1 || targetIdx < 0 || targetIdx >= orderedIds.length) return;

  [orderedIds[idx], orderedIds[targetIdx]] = [orderedIds[targetIdx], orderedIds[idx]];
  localStorage.setItem(STORAGE_KEYS.ORDER, JSON.stringify(orderedIds));

  renderChannelGrid();
  renderSettingsChannelList();
  refreshAllChannelEpg();
}

function toggleChannelVisibility(channelId) {
  const hidden = getHiddenChannels();
  if (hidden.has(channelId)) {
    hidden.delete(channelId);
  } else {
    hidden.add(channelId);
  }
  localStorage.setItem(STORAGE_KEYS.HIDDEN, JSON.stringify(Array.from(hidden)));

  renderChannelGrid();
  renderSettingsChannelList();
  refreshAllChannelEpg();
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

        row.addEventListener('click', () =>
          playStream(videoUrl, `${item.channel}: ${item.title}`, false, null, item.url_subtitle || null)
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

// 3. Video-Player, EPG im Player, Untertitel & konstante Timeshift-Pufferlänge
function setupSubtitleButton() {
  subtitleBtn.addEventListener('click', () => {
    subtitlesEnabled = !subtitlesEnabled;
    applySubtitleState();
    showHud();
  });
}

function applySubtitleState() {
  let hasAnyTrack = false;

  if (hls && hls.subtitleTracks && hls.subtitleTracks.length > 0) {
    hasAnyTrack = true;
    hls.subtitleTrack = subtitlesEnabled ? 0 : -1;
  }

  if (video.textTracks && video.textTracks.length > 0) {
    hasAnyTrack = true;
    for (let i = 0; i < video.textTracks.length; i++) {
      video.textTracks[i].mode = subtitlesEnabled ? 'showing' : 'hidden';
    }
  }

  if (!hasAnyTrack) {
    subtitleBtn.textContent = 'UT: Keine';
    subtitleBtn.classList.remove('active');
  } else if (subtitlesEnabled) {
    subtitleBtn.textContent = 'UT: An';
    subtitleBtn.classList.add('active');
  } else {
    subtitleBtn.textContent = 'UT: Aus';
    subtitleBtn.classList.remove('active');
  }
}

async function updatePlayerLiveEpg(channelId, showHudOnUpdate = false) {
  if (!channelId || !isCurrentStreamLive) return;
  clearTimeout(epgRefreshTimer);

  const show = await fetchChannelEpg(channelId);
  if (!show || currentChannelId !== channelId) return;

  epgCache[channelId] = show;
  applyEpgToCard(channelId, show);

  playerTitle.textContent = `${currentChannelName}: ${show.title}`;
  const startStr = formatClock(show.startTime);
  const endStr = formatClock(show.endTime);
  const timeRange = startStr && endStr ? `${startStr} – ${endStr}` : '';
  playerEpgInfo.textContent = [timeRange, show.subtitle].filter(Boolean).join(' • ');

  if (showHudOnUpdate) showHud();

  if (show.endTime) {
    const msUntilEnd = new Date(show.endTime).getTime() - Date.now();
    const delay = msUntilEnd > 0 ? msUntilEnd + 3000 : 60000;
    epgRefreshTimer = setTimeout(() => updatePlayerLiveEpg(channelId, true), delay);
  }
}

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

      // Feste Pufferlänge einmalig übernehmen, damit sie nicht sekündlich hochzählt
      if (fixedRewindWindow <= 0) {
        fixedRewindWindow = Math.max(1, liveEdge - start);
      }

      const offsetBehindLive = Math.max(0, liveEdge - video.currentTime);
      const isAtLiveEdge = offsetBehindLive < 5;

      // Links: konstante maximale Rückspulzeit mit Minus
      timeLeftEl.textContent = `-${formatTime(fixedRewindWindow)}`;

      // Rechts: rot LIVE oder aktueller negativer Versatz
      if (isAtLiveEdge) {
        timeRightEl.textContent = 'LIVE';
        timeRightEl.classList.add('is-live');
      } else {
        timeRightEl.textContent = `-${formatTime(offsetBehindLive)}`;
        timeRightEl.classList.remove('is-live');
      }

      const ratio = Math.min(1, Math.max(0, 1 - offsetBehindLive / fixedRewindWindow));
      const pct = (ratio * 100).toFixed(2);
      progressFill.style.width = `${pct}%`;
      progressThumb.style.left = `${pct}%`;
    } else {
      timeLeftEl.textContent = fixedRewindWindow > 0 ? `-${formatTime(fixedRewindWindow)}` : '-00:00';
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
}

function playStream(url, title, isLive = false, channelId = null, vttUrl = null) {
  isCurrentStreamLive = isLive;
  currentChannelId = channelId;
  currentChannelName = title;
  fixedRewindWindow = 0;

  playerTitle.textContent = title;
  playerEpgInfo.textContent = '';
  playerOverlay.classList.remove('hidden');

  if (document.activeElement) {
    document.activeElement.blur();
  }

  // Alte <track>-Elemente entfernen
  video.querySelectorAll('track').forEach((t) => t.remove());

  if (hls) {
    hls.destroy();
    hls = null;
  }

  if (vttUrl) {
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = 'Deutsch';
    track.srclang = 'de';
    track.src = vttUrl;
    video.appendChild(track);
  }

  if (url.includes('.m3u8') && Hls.isSupported()) {
    hls = new Hls({
      liveSyncDurationCount: 3,
      enableWebVTT: true
    });
    hls.loadSource(url);
    hls.attachMedia(video);

    hls.on(Hls.Events.LEVEL_LOADED, (_event, data) => {
      if (isLive && fixedRewindWindow <= 0 && data.details && data.details.totalduration > 0) {
        fixedRewindWindow = data.details.totalduration;
        updateTimelineUI();
      }
    });

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      video.play();
      applySubtitleState();
    });

    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
      applySubtitleState();
    });
  } else {
    video.src = url;
    video.play();
    setTimeout(applySubtitleState, 300);
  }

  if (isLive && channelId) {
    const cached = epgCache[channelId];
    if (cached) {
      playerTitle.textContent = `${title}: ${cached.title}`;
      const startStr = formatClock(cached.startTime);
      const endStr = formatClock(cached.endTime);
      playerEpgInfo.textContent = [startStr && endStr ? `${startStr} – ${endStr}` : '', cached.subtitle]
        .filter(Boolean)
        .join(' • ');
    }
    updatePlayerLiveEpg(channelId, false);
  }

  updateTimelineUI();
  showHud();
}

function stopStream() {
  clearTimeout(epgRefreshTimer);
  currentChannelId = null;
  video.pause();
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
  const cRect = current.getBoundingClientRect();
  const cCenterX = cRect.left + cRect.width / 2;
  const cCenterY = cRect.top + cRect.height / 2;

  // Sonderfall: Aus der linken Seitenleiste nach rechts in den aktiven Inhaltsbereich springen
  if (direction === 'ArrowRight' && current.closest('#sidebar')) {
    const contentItems = items.filter((el) => el.closest('#content'));
    if (contentItems.length > 0) {
      contentItems.sort((a, b) => {
        const ra = a.getBoundingClientRect();
        const rb = b.getBoundingClientRect();
        return Math.abs(ra.top - cRect.top) + ra.left - (Math.abs(rb.top - cRect.top) + rb.left);
      });
      return contentItems[0];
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
    } else if (direction === 'ArrowRight' && dx > 20 && Math.abs(dy) < cRect.height * 0.6) {
      isValid = true;
      score = dx + Math.abs(dy) * 3;
    } else if (direction === 'ArrowLeft' && dx < -20 && Math.abs(dy) < cRect.height * 0.6) {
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
    seekDirection = null;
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
      if (!e.repeat || seekDirection !== e.key) {
        seekHoldStartTime = Date.now();
        seekDirection = e.key;
      }
      const heldMs = Date.now() - (seekHoldStartTime || Date.now());
      const step = heldMs >= 2000 ? 60 : 15;

      if (e.key === 'ArrowRight') {
        if (isCurrentStreamLive && video.seekable && video.seekable.length > 0) {
          const liveEdge = video.seekable.end(video.seekable.length - 1);
          video.currentTime = Math.min(liveEdge - 1, video.currentTime + step);
        } else {
          video.currentTime += step;
        }
      } else {
        if (isCurrentStreamLive && video.seekable && video.seekable.length > 0) {
          const liveEdge = video.seekable.end(video.seekable.length - 1);
          const minAllowed = Math.max(video.seekable.start(0), liveEdge - fixedRewindWindow);
          video.currentTime = Math.max(minAllowed, video.currentTime - step);
        } else {
          video.currentTime = Math.max(0, video.currentTime - step);
        }
      }
      updateTimelineUI();
    }
    return;
  }

  // OK / Enter auf fokussiertem Element auslösen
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
