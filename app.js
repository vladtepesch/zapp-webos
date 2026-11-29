const ZAPP_CHANNELS_URL = 'https://' + 'raw.githubusercontent.com/mediathekview/zapp/main/app/src/main/res/raw/channels.json';
const ZAPP_DRAWABLE_BASE = 'https://' + 'raw.githubusercontent.com/mediathekview/zapp/main/app/src/main/res/drawable/';
const ZAPP_EPG_API_BASE = 'https://' + 'api.zapp.mediathekview.de/v1/shows/';
const MEDIATHEK_API_URL = 'https://' + 'mediathekviewweb.de/api/query';

const STORAGE_KEY_COLS = 'zapp_webos_columns';
const STORAGE_KEY_ORDER = 'zapp_webos_channel_order';
const STORAGE_KEY_HIDDEN = 'zapp_webos_hidden_channels';

const CHANNEL_STREAM_OVERRIDES = {
  tagesschau24: 'https://' + 'tagesschau.akamaized.net/hls/live/2020115/tagesschau/tagesschau_1/master.m3u8',
  one: 'https://' + 'mcdn.one.ard.de/ardone/hls/master.m3u8',
  ndr_hh: 'https://' + 'mcdn.ndr.de/ndr/hls/ndr_fs/ndr_hh/master.m3u8',
  ndr_mv: 'https://' + 'mcdn.ndr.de/ndr/hls/ndr_fs/ndr_mv/master.m3u8',
  ndr_nds: 'https://' + 'mcdn.ndr.de/ndr/hls/ndr_fs/ndr_nds/master.m3u8',
  ndr_sh: 'https://' + 'mcdn.ndr.de/ndr/hls/ndr_fs/ndr_sh/master.m3u8'
};

const LOGO_ID_ALIASES = {
  br_nord: 'br',
  br_sued: 'br',
  mdr_sachsen: 'mdr',
  mdr_sachsen_anhalt: 'mdr',
  mdr_thueringen: 'mdr',
  ndr_hh: 'ndr',
  ndr_mv: 'ndr',
  ndr_nds: 'ndr',
  ndr_sh: 'ndr',
  rbb_berlin: 'rbb',
  rbb_brandenburg: 'rbb',
  swr_bw: 'swr',
  swr_rp: 'swr',
  parlamentsfernsehen_1: 'parlamentsfernsehen',
  parlamentsfernsehen_2: 'parlamentsfernsehen'
};

let hls = null;
let hudTimeout = null;
let epgRefreshTimer = null;
let playerEpgRefreshTimer = null;
let isCurrentStreamLive = false;
let currentLiveChannel = null;
let subtitlesEnabled = false;
let seekHoldStartTime = 0;
let lastSeekDirection = null;

let rawChannels = [];
const epgCache = {};
const logoSvgCache = {};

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
const channelGrid = document.getElementById('channel-grid');

// Initialisierung
document.addEventListener('DOMContentLoaded', () => {
  applySavedColumnCount();
  loadChannels();
  setupNavigation();
  setupSettingsUI();
  setupMediathekSearch();
  setupPlayerTimeline();
  setupSubtitleControls();
  updateFocusables();
});

// --- Einstellungen: Spalten & Senderreihenfolge ---
function getSavedColumns() {
  const val = parseInt(localStorage.getItem(STORAGE_KEY_COLS), 10);
  return [1, 2, 3, 4].includes(val) ? val : 2;
}

function setSavedColumns(cols) {
  localStorage.setItem(STORAGE_KEY_COLS, String(cols));
  applySavedColumnCount();
}

function applySavedColumnCount() {
  const cols = getSavedColumns();
  channelGrid.classList.remove('cols-1', 'cols-2', 'cols-3', 'cols-4');
  channelGrid.classList.add(`cols-${cols}`);

  document.querySelectorAll('.col-opt-btn').forEach((btn) => {
    btn.classList.toggle('selected', parseInt(btn.dataset.cols, 10) === cols);
  });
}

function getSavedChannelOrder() {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY_ORDER));
    return Array.isArray(data) ? data : [];
  } catch (e) {
    return [];
  }
}

function saveChannelOrder(orderIds) {
  localStorage.setItem(STORAGE_KEY_ORDER, JSON.stringify(orderIds));
}

function getHiddenChannelIds() {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY_HIDDEN));
    return new Set(Array.isArray(data) ? data : []);
  } catch (e) {
    return new Set();
  }
}

function saveHiddenChannelIds(hiddenSet) {
  localStorage.setItem(STORAGE_KEY_HIDDEN, JSON.stringify(Array.from(hiddenSet)));
}

function getOrderedChannels() {
  const savedOrder = getSavedChannelOrder();
  if (savedOrder.length === 0) return [...rawChannels];

  const map = new Map(rawChannels.map((c) => [c.id, c]));
  const ordered = [];

  savedOrder.forEach((id) => {
    if (map.has(id)) {
      ordered.push(map.get(id));
      map.delete(id);
    }
  });

  // Neu hinzugekommene Sender hinten anhängen
  map.forEach((c) => ordered.push(c));
  return ordered;
}

function setupSettingsUI() {
  document.querySelectorAll('.col-opt-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      setSavedColumns(parseInt(btn.dataset.cols, 10));
    });
  });

  const resetBtn = document.getElementById('reset-order-btn');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      localStorage.removeItem(STORAGE_KEY_ORDER);
      localStorage.removeItem(STORAGE_KEY_HIDDEN);
      renderLiveGrid();
      renderSettingsChannelList();
      updateFocusables();
    });
  }
}

function renderSettingsChannelList() {
  const listEl = document.getElementById('settings-channel-list');
  if (!listEl) return;

  const ordered = getOrderedChannels();
  const hiddenSet = getHiddenChannelIds();
  listEl.innerHTML = '';

  ordered.forEach((channel, idx) => {
    const isHidden = hiddenSet.has(channel.id);
    const row = document.createElement('div');
    row.className = `settings-channel-row${isHidden ? ' is-hidden' : ''}`;

    const info = document.createElement('div');
    info.className = 'settings-channel-info';
    info.innerHTML = `
      <span class="settings-pos">${idx + 1}.</span>
      <span class="settings-color-dot" style="background:${channel.color || '#4da3ff'}"></span>
      <span class="settings-channel-name">${channel.name}</span>
    `;

    const actions = document.createElement('div');
    actions.className = 'settings-actions';

    const upBtn = document.createElement('button');
    upBtn.className = 'order-btn focusable';
    upBtn.textContent = '▲ Hoch';
    upBtn.disabled = idx === 0;
    upBtn.addEventListener('click', () => moveChannelOrder(idx, -1, 'up'));

    const downBtn = document.createElement('button');
    downBtn.className = 'order-btn focusable';
    downBtn.textContent = '▼ Runter';
    downBtn.disabled = idx === ordered.length - 1;
    downBtn.addEventListener('click', () => moveChannelOrder(idx, 1, 'down'));

    const visBtn = document.createElement('button');
    visBtn.className = `order-btn toggle-vis focusable${isHidden ? ' off' : ''}`;
    visBtn.textContent = isHidden ? 'Ausgeblendet' : 'Sichtbar';
    visBtn.addEventListener('click', () => toggleChannelVisibility(channel.id, idx));

    actions.appendChild(upBtn);
    actions.appendChild(downBtn);
    actions.appendChild(visBtn);

    row.appendChild(info);
    row.appendChild(actions);
    listEl.appendChild(row);
  });
}

function moveChannelOrder(index, delta, btnType) {
  const ordered = getOrderedChannels();
  const targetIndex = index + delta;
  if (targetIndex < 0 || targetIndex >= ordered.length) return;

  const temp = ordered[index];
  ordered[index] = ordered[targetIndex];
  ordered[targetIndex] = temp;

  saveChannelOrder(ordered.map((c) => c.id));
  renderLiveGrid();
  renderSettingsChannelList();

  // Fokus auf denselben Button in der verschobenen Zeile halten
  const rows = document.querySelectorAll('#settings-channel-list .settings-channel-row');
  if (rows[targetIndex]) {
    const btns = rows[targetIndex].querySelectorAll('.order-btn');
    const targetBtn = btnType === 'up' ? btns[0] : btns[1];
    if (targetBtn && !targetBtn.disabled) {
      targetBtn.focus();
      targetBtn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } else if (btns[0]) {
      btns[0].focus();
    }
  }
}

function toggleChannelVisibility(channelId, rowIndex) {
  const hiddenSet = getHiddenChannelIds();
  if (hiddenSet.has(channelId)) {
    hiddenSet.delete(channelId);
  } else {
    hiddenSet.add(channelId);
  }
  saveHiddenChannelIds(hiddenSet);
  renderLiveGrid();
  renderSettingsChannelList();

  const rows = document.querySelectorAll('#settings-channel-list .settings-channel-row');
  if (rows[rowIndex]) {
    const visBtn = rows[rowIndex].querySelector('.toggle-vis');
    if (visBtn) visBtn.focus();
  }
}

// --- Android VectorDrawable XML -> SVG Konverter ---
function androidColorToCss(colorStr) {
  if (!colorStr || !colorStr.startsWith('#')) return colorStr || 'currentColor';
  if (colorStr.length === 9) {
    const alpha = parseInt(colorStr.slice(1, 3), 16) / 255;
    const r = parseInt(colorStr.slice(3, 5), 16);
    const g = parseInt(colorStr.slice(5, 7), 16);
    const b = parseInt(colorStr.slice(7, 9), 16);
    return `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
  }
  return colorStr;
}

function convertVectorXmlToSvg(xmlText) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const vectorEl = doc.querySelector('vector');
  if (!vectorEl) return null;

  const vw = vectorEl.getAttribute('android:viewportWidth') || '100';
  const vh = vectorEl.getAttribute('android:viewportHeight') || '100';
  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);

  function parseNode(node, parentSvg) {
    Array.from(node.children).forEach((child) => {
      if (child.tagName === 'path') {
        const pathData = child.getAttribute('android:pathData');
        if (!pathData) return;
        const p = document.createElementNS(svgNs, 'path');
        p.setAttribute('d', pathData);
        const fill = child.getAttribute('android:fillColor');
        if (fill && !fill.startsWith('@')) p.setAttribute('fill', androidColorToCss(fill));
        const stroke = child.getAttribute('android:strokeColor');
        if (stroke && !stroke.startsWith('@')) {
          p.setAttribute('stroke', androidColorToCss(stroke));
          p.setAttribute('stroke-width', child.getAttribute('android:strokeWidth') || '1');
        }
        if (child.getAttribute('android:fillType') === 'evenOdd') {
          p.setAttribute('fill-rule', 'evenodd');
        }
        parentSvg.appendChild(p);
      } else if (child.tagName === 'group') {
        const g = document.createElementNS(svgNs, 'g');
        const tx = child.getAttribute('android:translateX') || '0';
        const ty = child.getAttribute('android:translateY') || '0';
        const sx = child.getAttribute('android:scaleX') || '1';
        const sy = child.getAttribute('android:scaleY') || '1';
        const rot = child.getAttribute('android:rotation') || '0';
        const px = child.getAttribute('android:pivotX') || '0';
        const py = child.getAttribute('android:pivotY') || '0';
        g.setAttribute('transform', `translate(${tx},${ty}) rotate(${rot},${px},${py}) scale(${sx},${sy})`);
        parseNode(child, g);
        parentSvg.appendChild(g);
      }
    });
  }

  parseNode(vectorEl, svg);
  return svg.outerHTML;
}

async function fetchChannelSvg(channelId) {
  if (logoSvgCache[channelId] !== undefined) return logoSvgCache[channelId];

  const candidates = [channelId];
  if (LOGO_ID_ALIASES[channelId]) candidates.push(LOGO_ID_ALIASES[channelId]);
  const baseId = channelId.split('_')[0];
  if (!candidates.includes(baseId)) candidates.push(baseId);

  for (const id of candidates) {
    try {
      const res = await fetch(`${ZAPP_DRAWABLE_BASE}channel_logo_${id}.xml`);
      if (!res.ok) continue;
      const xml = await res.text();
      const svgMarkup = convertVectorXmlToSvg(xml);
      if (svgMarkup) {
        logoSvgCache[channelId] = svgMarkup;
        return svgMarkup;
      }
    } catch (e) {
      // Nächsten Kandidaten testen
    }
  }
  logoSvgCache[channelId] = null;
  return null;
}

// --- EPG (Aktuelle Sendung + Fortschritt) ---
function formatClockTime(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

function calculateProgressPercent(startIso, endIso) {
  if (!startIso || !endIso) return 0;
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  const now = Date.now();
  if (isNaN(start) || isNaN(end) || end <= start) return 0;
  const ratio = ((now - start) / (end - start)) * 100;
  return Math.max(0, Math.min(100, ratio));
}

async function fetchChannelEpg(channelId) {
  try {
    const res = await fetch(`${ZAPP_EPG_API_BASE}${encodeURIComponent(channelId)}`);
    if (!res.ok) return null;
    const data = await res.json();
    const show = Array.isArray(data.shows) ? data.shows[0] : data.shows;
    if (show && show.title) {
      epgCache[channelId] = show;
      return show;
    }
  } catch (e) {
    // EPG nicht verfügbar
  }
  return null;
}

function updateCardEpg(channelId, show) {
  const timeEl = document.getElementById(`epg-time-${channelId}`);
  const titleEl = document.getElementById(`epg-title-${channelId}`);
  const subEl = document.getElementById(`epg-sub-${channelId}`);
  const progEl = document.getElementById(`epg-prog-${channelId}`);

  if (!titleEl) return;

  if (!show) {
    if (timeEl) timeEl.textContent = 'Live-Stream';
    titleEl.textContent = 'Keine Programminfo verfügbar';
    if (subEl) subEl.textContent = '';
    if (progEl) progEl.style.width = '0%';
    return;
  }

  const startStr = formatClockTime(show.startTime);
  const endStr = formatClockTime(show.endTime);
  if (timeEl) {
    timeEl.textContent = startStr && endStr ? `${startStr} – ${endStr}` : 'Jetzt läuft';
  }
  titleEl.textContent = show.title;
  if (subEl) {
    subEl.textContent = show.subtitle || '';
  }
  if (progEl) {
    progEl.style.width = `${calculateProgressPercent(show.startTime, show.endTime).toFixed(1)}%`;
  }

  if (currentLiveChannel && currentLiveChannel.id === channelId && !playerOverlay.classList.contains('hidden')) {
    updatePlayerEpgDisplay(currentLiveChannel, show);
  }
}

function updatePlayerEpgDisplay(channel, show) {
  if (!channel) return;
  if (!show) {
    playerTitle.textContent = channel.name;
    playerEpgInfo.textContent = channel.subtitle || 'Live-Stream';
    return;
  }

  playerTitle.textContent = `${channel.name}: ${show.title}`;
  const startStr = formatClockTime(show.startTime);
  const endStr = formatClockTime(show.endTime);
  const timeRange = startStr && endStr ? `${startStr} – ${endStr}` : '';
  const details = [timeRange, show.subtitle].filter(Boolean).join(' • ');
  playerEpgInfo.textContent = details || 'Live-Stream';
}

function scheduleNextPlayerEpgRefresh(channel, show) {
  clearTimeout(playerEpgRefreshTimer);
  if (!channel || !isCurrentStreamLive || playerOverlay.classList.contains('hidden')) return;

  let delayMs = 60000;
  if (show && show.endTime) {
    const endMs = new Date(show.endTime).getTime();
    if (!isNaN(endMs)) {
      const remaining = endMs - Date.now();
      delayMs = remaining > 0 ? remaining + 3000 : 15000;
    }
  }

  playerEpgRefreshTimer = setTimeout(async () => {
    if (!currentLiveChannel || currentLiveChannel.id !== channel.id || playerOverlay.classList.contains('hidden')) {
      return;
    }
    const prevTitle = epgCache[channel.id]?.title;
    const updatedShow = await fetchChannelEpg(channel.id);
    updateCardEpg(channel.id, updatedShow);

    if (updatedShow && updatedShow.title !== prevTitle) {
      showHud();
    }
    scheduleNextPlayerEpgRefresh(channel, updatedShow);
  }, delayMs);
}

async function refreshAllEpg() {
  const hiddenSet = getHiddenChannelIds();
  const visibleChannels = getOrderedChannels().filter((c) => !hiddenSet.has(c.id));
  await Promise.all(
    visibleChannels.map(async (channel) => {
      const show = await fetchChannelEpg(channel.id);
      updateCardEpg(channel.id, show);
    })
  );
}

// 1. Senderliste laden & rendern
async function loadChannels() {
  try {
    const response = await fetch(ZAPP_CHANNELS_URL);
    const channels = await response.json();
    rawChannels = channels.filter((c) => Boolean(c.stream_url));

    renderLiveGrid();
    renderSettingsChannelList();
    updateFocusables();

    clearInterval(epgRefreshTimer);
    epgRefreshTimer = setInterval(refreshAllEpg, 60000);
  } catch (err) {
    channelGrid.innerHTML = 'Fehler beim Laden der Senderliste. Bitte Internetverbindung prüfen.';
  }
}

function renderLiveGrid() {
  const hiddenSet = getHiddenChannelIds();
  const visibleChannels = getOrderedChannels().filter((c) => !hiddenSet.has(c.id));

  channelGrid.innerHTML = '';

  visibleChannels.forEach((channel) => {
    const streamUrl = CHANNEL_STREAM_OVERRIDES[channel.id] || channel.stream_url;
    const card = document.createElement('div');
    card.className = 'channel-card focusable';
    card.tabIndex = 0;

    const accentColor = channel.color || '#4da3ff';
    card.style.borderLeft = `10px solid ${accentColor}`;

    // Linke Seite: Logo + Sendername
    const leftCol = document.createElement('div');
    leftCol.className = 'channel-left';

    const logoBox = document.createElement('div');
    logoBox.className = 'channel-logo-box';
    logoBox.innerHTML = `<span class="channel-logo-badge" style="background:${accentColor}">${channel.name}</span>`;

    const nameEl = document.createElement('div');
    nameEl.className = 'channel-name';
    nameEl.textContent = channel.name;

    leftCol.appendChild(logoBox);
    leftCol.appendChild(nameEl);

    // Rechte Seite: EPG + Fortschrittsbalken
    const rightCol = document.createElement('div');
    rightCol.className = 'channel-right';
    rightCol.innerHTML = `
      <div>
        <div class="epg-time" id="epg-time-${channel.id}">Lade Programm...</div>
        <div class="epg-title" id="epg-title-${channel.id}">${channel.subtitle || channel.name}</div>
        <div class="epg-subtitle" id="epg-sub-${channel.id}"></div>
      </div>
      <div class="epg-progress-track">
        <div class="epg-progress-fill" id="epg-prog-${channel.id}"></div>
      </div>
    `;

    card.appendChild(leftCol);
    card.appendChild(rightCol);
    card.addEventListener('click', () => playStream(streamUrl, channel.name, true, channel));
    channelGrid.appendChild(card);

    // Logo nachladen (aus Cache oder GitHub)
    fetchChannelSvg(channel.id).then((svgMarkup) => {
      if (svgMarkup) logoBox.innerHTML = svgMarkup;
    });

    // EPG direkt aus Cache setzen und frisch abrufen
    if (epgCache[channel.id]) {
      updateCardEpg(channel.id, epgCache[channel.id]);
    }
    fetchChannelEpg(channel.id).then((show) => updateCardEpg(channel.id, show));
  });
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

        row.addEventListener('click', () => {
          playStream(videoUrl, `${item.channel}: ${item.title}`, false, null, item.url_subtitle || '');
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
    if (e.key === 'Enter' || e.keyCode === 13) performSearch();
  });
}

// 3. Untertitel-Verwaltung
function clearExternalSubtitles() {
  Array.from(video.querySelectorAll('track')).forEach((t) => t.remove());
}

function getAvailableTextTracks() {
  const tracks = [];
  if (video.textTracks) {
    for (let i = 0; i < video.textTracks.length; i++) {
      const t = video.textTracks[i];
      if (t.kind === 'subtitles' || t.kind === 'captions') {
        tracks.push(t);
      }
    }
  }
  return tracks;
}

function applySubtitleState() {
  const domTracks = getAvailableTextTracks();
  const hasHlsTracks = hls && Array.isArray(hls.subtitleTracks) && hls.subtitleTracks.length > 0;
  const hasAny = domTracks.length > 0 || hasHlsTracks;

  if (!hasAny) {
    subtitleBtn.textContent = 'UT: Keine';
    subtitleBtn.classList.remove('active');
    subtitleBtn.classList.add('disabled');
    return;
  }

  subtitleBtn.classList.remove('disabled');

  if (subtitlesEnabled) {
    subtitleBtn.textContent = 'UT: An';
    subtitleBtn.classList.add('active');
    if (hasHlsTracks) {
      hls.subtitleTrack = 0;
      hls.subtitleDisplay = true;
    }
    domTracks.forEach((t, idx) => {
      t.mode = idx === 0 ? 'showing' : 'disabled';
    });
  } else {
    subtitleBtn.textContent = 'UT: Aus';
    subtitleBtn.classList.remove('active');
    if (hasHlsTracks) {
      hls.subtitleTrack = -1;
      hls.subtitleDisplay = false;
    }
    domTracks.forEach((t) => {
      t.mode = 'disabled';
    });
  }
}

function setupSubtitleControls() {
  subtitleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const domTracks = getAvailableTextTracks();
    const hasHlsTracks = hls && Array.isArray(hls.subtitleTracks) && hls.subtitleTracks.length > 0;
    if (domTracks.length === 0 && !hasHlsTracks) return;

    subtitlesEnabled = !subtitlesEnabled;
    applySubtitleState();
    showHud();
  });

  if (video.textTracks) {
    video.textTracks.addEventListener('addtrack', () => applySubtitleState());
    video.textTracks.addEventListener('change', () => {
      if (!subtitlesEnabled) {
        getAvailableTextTracks().forEach((t) => {
          if (t.mode === 'showing') t.mode = 'disabled';
        });
      }
    });
  }
}

// 4. Video-Player & Positionsbalken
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

      timeLeftEl.textContent = windowLength < 3 ? '-00:00' : `-${formatTime(windowLength)}`;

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
}

function playStream(url, title, isLive = false, channelObj = null, subtitleUrl = '') {
  isCurrentStreamLive = isLive;
  currentLiveChannel = isLive ? channelObj : null;
  subtitlesEnabled = false;
  clearExternalSubtitles();
  clearTimeout(playerEpgRefreshTimer);

  if (isLive && channelObj) {
    const cachedShow = epgCache[channelObj.id] || null;
    updatePlayerEpgDisplay(channelObj, cachedShow);
    fetchChannelEpg(channelObj.id).then((freshShow) => {
      updateCardEpg(channelObj.id, freshShow);
      scheduleNextPlayerEpgRefresh(channelObj, freshShow);
    });
  } else {
    playerTitle.textContent = title;
    playerEpgInfo.textContent = 'Mediathek On-Demand';
  }

  playerOverlay.classList.remove('hidden');
  if (document.activeElement) document.activeElement.blur();
  updateTimelineUI();
  applySubtitleState();
  showHud();

  if (hls) {
    hls.destroy();
    hls = null;
  }

  if (subtitleUrl) {
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = 'Deutsch';
    track.srclang = 'de';
    track.src = subtitleUrl;
    video.appendChild(track);
    applySubtitleState();
  }

  if (url.includes('.m3u8') && Hls.isSupported()) {
    hls = new Hls({
      liveSyncDurationCount: 3,
      enableWorker: true,
      lowLatencyMode: false,
      renderTextTracksNatively: true
    });

    hls.loadSource(url);
    hls.attachMedia(video);

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      applySubtitleState();
      video.play().catch(() => {});
    });

    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
      applySubtitleState();
    });

    hls.on(Hls.Events.ERROR, (event, data) => {
      if (data.fatal) {
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          playerEpgInfo.textContent = 'Netzwerk-/CORS-Fehler im PC-Browser (läuft nativ auf webOS TV)';
          hls.startLoad();
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          playerEpgInfo.textContent = `Stream-Fehler (${data.details})`;
          hls.destroy();
        }
      }
    });
  } else {
    video.src = url;
    video.play().catch(() => {});
  }
}

function stopStream() {
  clearTimeout(playerEpgRefreshTimer);
  currentLiveChannel = null;
  video.pause();
  clearExternalSubtitles();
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
  hudTimeout = setTimeout(() => {
    if (document.activeElement !== subtitleBtn) {
      playerHud.classList.add('fade');
    }
  }, 4500);
}

// 5. Tab-Wechsel & 2D-Raster-Navigation
function setupNavigation() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));

      btn.classList.add('active');
      document.getElementById(`view-${btn.dataset.tab}`).classList.add('active');
      if (btn.dataset.tab === 'settings') {
        renderSettingsChannelList();
      }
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
    const firstContent = items.find((el) => el.closest('#content'));
    (firstContent || items[0]).focus();
  }
}

function findNext2DElement(current, direction) {
  const items = getVisibleFocusables().filter((el) => el !== current);
  if (items.length === 0) return null;

  if (current && current.closest('#sidebar') && direction === 'ArrowRight') {
    const contentItems = items.filter((el) => el.closest('#content'));
    if (contentItems.length === 0) return null;

    const cRect = current.getBoundingClientRect();
    const cCenterY = cRect.top + cRect.height / 2;
    let bestInContent = contentItems[0];
    let minDy = Infinity;

    contentItems.forEach((el) => {
      const r = el.getBoundingClientRect();
      const dy = Math.abs((r.top + r.height / 2) - cCenterY);
      if (dy < minDy) {
        minDy = dy;
        bestInContent = el;
      }
    });
    return bestInContent;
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
    } else if (direction === 'ArrowRight' && dx > 20 && Math.abs(dy) < Math.max(cRect.height * 0.75, 60)) {
      isValid = true;
      score = dx + Math.abs(dy) * 3;
    } else if (direction === 'ArrowLeft' && dx < -20 && Math.abs(dy) < Math.max(cRect.height * 0.75, 60)) {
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
    lastSeekDirection = null;
  }
});

document.addEventListener('keydown', (e) => {
  if (e.keyCode === 461 || e.key === 'Escape' || (e.key === 'Backspace' && document.activeElement.tagName !== 'INPUT')) {
    if (!playerOverlay.classList.contains('hidden')) {
      e.preventDefault();
      stopStream();
      updateFocusables();
    }
    return;
  }

  if (!playerOverlay.classList.contains('hidden')) {
    showHud();
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      subtitleBtn.focus();
      return;
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      subtitleBtn.blur();
      return;
    }

    if (e.key === 'Enter' || e.keyCode === 13) {
      e.preventDefault();
      if (document.activeElement === subtitleBtn) {
        subtitleBtn.click();
      } else {
        video.paused ? video.play() : video.pause();
      }
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const now = Date.now();
      if (!e.repeat || lastSeekDirection !== e.key || seekHoldStartTime === 0) {
        seekHoldStartTime = now;
        lastSeekDirection = e.key;
      }
      const heldDurationMs = now - seekHoldStartTime;
      const stepSeconds = heldDurationMs >= 2000 ? 60 : 15;

      video.currentTime += e.key === 'ArrowRight' ? stepSeconds : -stepSeconds;
      updateTimelineUI();
    }
    return;
  }

  if ((e.key === 'Enter' || e.keyCode === 13) && document.activeElement) {
    const active = document.activeElement;
    if (active.classList.contains('focusable') && active.tagName !== 'INPUT' && active.tagName !== 'BUTTON') {
      e.preventDefault();
      active.click();
      return;
    }
  }

  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
    if (document.activeElement && document.activeElement.tagName === 'INPUT' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      return;
    }
    e.preventDefault();
    const current = document.activeElement && document.activeElement.classList.contains('focusable')
      ? document.activeElement
      : getVisibleFocusables()[0];

    if (current) {
      const nextEl = findNext2DElement(current, e.key);
      if (nextEl) {
        nextEl.focus();
        nextEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }
  }
});
