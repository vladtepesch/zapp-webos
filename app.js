const ZAPP_CHANNELS_URL = 'https://' + 'raw.githubusercontent.com/mediathekview/zapp/main/app/src/main/res/raw/channels.json';
const ZAPP_DRAWABLE_BASE = 'https://' + 'raw.githubusercontent.com/mediathekview/zapp/main/app/src/main/res/drawable/';
const ZAPP_BACKEND_URL = 'https://' + 'api.zapp.mediathekview.de/v1/shows/';
const MEDIATHEK_API_URL = 'https://' + 'mediathekviewweb.de/api/query';

let hls = null;
let hudTimeout = null;
let isCurrentStreamLive = false;
let currentChannelId = null;
let currentChannelName = '';
let playerEpgTimer = null;
let seekHoldStartTime = 0;
let seekHoldDirection = null;

const epgCache = {};
const epgCards = {};

// DOM-Elemente
const video = document.getElementById('video-player');
const playerOverlay = document.getElementById('player-overlay');
const playerHud = document.getElementById('player-hud');
const playerTitle = document.getElementById('player-title');
const playerEpgEl = document.getElementById('player-epg');
const subtitleBtn = document.getElementById('subtitle-btn');
const timeLeftEl = document.getElementById('player-time-left');
const timeRightEl = document.getElementById('player-time-right');
const progressFill = document.getElementById('progress-fill');
const progressThumb = document.getElementById('progress-thumb');

// Initialisierung
document.addEventListener('DOMContentLoaded', () => {
  loadChannels();
  setupNavigation();
  setupMediathekSearch();
  setupPlayerControls();
  updateFocusables();

  // Alle 60 Sekunden alle EPG-Kacheln & Fortschrittsbalken aktualisieren
  setInterval(refreshAllEpg, 60000);
});

// 1. Senderliste + Zapp-Vektorlogos laden
async function loadChannels() {
  const grid = document.getElementById('channel-grid');
  try {
    const response = await fetch(ZAPP_CHANNELS_URL);
    const channels = await response.json();
    grid.innerHTML = '';

    channels.forEach((channel) => {
      if (!channel.stream_url) return;

      const card = document.createElement('div');
      card.className = 'channel-card focusable';
      card.tabIndex = 0;

      const accentColor = channel.color || '#4da3ff';
      card.style.borderLeft = `10px solid ${accentColor}`;

      // Linke Spalte: Logo + Sendername
      const leftCol = document.createElement('div');
      leftCol.className = 'channel-left';

      const logoBox = document.createElement('div');
      logoBox.className = 'channel-logo-box';
      logoBox.innerHTML = `<span class="channel-logo-badge" style="background:${accentColor}">${channel.name}</span>`;
      loadZappVectorLogo(channel.id, logoBox, channel.name, accentColor);

      const nameEl = document.createElement('div');
      nameEl.className = 'channel-name';
      nameEl.textContent = channel.name;

      leftCol.appendChild(logoBox);
      leftCol.appendChild(nameEl);

      // Rechte Spalte: Aktuelle Sendung + Zeit + Fortschrittsbalken
      const rightCol = document.createElement('div');
      rightCol.className = 'channel-right';
      rightCol.innerHTML = `
        <div class="epg-time">Lade Programm...</div>
        <div class="epg-title">${channel.subtitle || 'Live-Stream'}</div>
        <div class="epg-subtitle"></div>
        <div class="epg-progress-track">
          <div class="epg-progress-fill" style="width: 0%; background-color: ${accentColor};"></div>
        </div>
      `;

      card.appendChild(leftCol);
      card.appendChild(rightCol);

      epgCards[channel.id] = {
        rightCol,
        fallbackSubtitle: channel.subtitle || 'Live-Stream',
        accentColor
      };

      card.addEventListener('click', () => playStream(channel.stream_url, channel.name, true, channel.id));
      grid.appendChild(card);

      fetchChannelEpg(channel.id);
    });

    updateFocusables();
  } catch (err) {
    grid.innerHTML = 'Fehler beim Laden der Senderliste. Bitte Internetverbindung prüfen.';
  }
}

// Android VectorDrawable XML aus dem Zapp-Repo in echtes HTML-SVG umwandeln
async function loadZappVectorLogo(channelId, container, channelName, accentColor) {
  const baseId = channelId.replace(/_(nord|sued|sachsen|sachsen_anhalt|thueringen|hh|mv|nds|sh|berlin|brandenburg|bw|rp)$/, '');
  const candidates = [channelId];
  if (baseId !== channelId) candidates.push(baseId);

  for (const id of candidates) {
    try {
      const res = await fetch(`${ZAPP_DRAWABLE_BASE}channel_logo_${id}.xml`);
      if (!res.ok) continue;
      const xmlText = await res.text();
      const svgEl = convertVectorDrawableToSvg(xmlText);
      if (svgEl) {
        container.innerHTML = '';
        container.appendChild(svgEl);
        return;
      }
    } catch (_) {
      // Fallback nutzen
    }
  }
  container.innerHTML = `<span class="channel-logo-badge" style="background:${accentColor}">${channelName}</span>`;
}

function convertVectorDrawableToSvg(xmlText) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const vector = doc.querySelector('vector');
  if (!vector) return null;

  const vw = vector.getAttribute('android:viewportWidth') || '100';
  const vh = vector.getAttribute('android:viewportHeight') || '100';

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');

  const parseNode = (node, targetParent) => {
    Array.from(node.children).forEach((child) => {
      if (child.tagName === 'group') {
        const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        const tx = parseFloat(child.getAttribute('android:translateX') || '0');
        const ty = parseFloat(child.getAttribute('android:translateY') || '0');
        const sx = parseFloat(child.getAttribute('android:scaleX') || '1');
        const sy = parseFloat(child.getAttribute('android:scaleY') || '1');
        const rot = parseFloat(child.getAttribute('android:rotation') || '0');
        const px = parseFloat(child.getAttribute('android:pivotX') || '0');
        const py = parseFloat(child.getAttribute('android:pivotY') || '0');

        const transforms = [];
        if (tx !== 0 || ty !== 0) transforms.push(`translate(${tx}, ${ty})`);
        if (rot !== 0) transforms.push(`rotate(${rot}, ${px}, ${py})`);
        if (sx !== 1 || sy !== 1) transforms.push(`scale(${sx}, ${sy})`);
        if (transforms.length > 0) g.setAttribute('transform', transforms.join(' '));

        parseNode(child, g);
        targetParent.appendChild(g);
      } else if (child.tagName === 'path') {
        const d = child.getAttribute('android:pathData');
        if (!d) return;
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', d);

        let fill = child.getAttribute('android:fillColor');
        if (fill) {
          if (fill.startsWith('@color/')) fill = '#ffffff';
          if (fill.length === 9 && fill.startsWith('#')) {
            const alpha = parseInt(fill.slice(1, 3), 16) / 255;
            fill = `#${fill.slice(3)}`;
            path.setAttribute('fill-opacity', alpha.toFixed(2));
          }
          path.setAttribute('fill', fill);
        } else {
          path.setAttribute('fill', 'none');
        }

        let stroke = child.getAttribute('android:strokeColor');
        if (stroke) {
          if (stroke.startsWith('@color/')) stroke = '#ffffff';
          path.setAttribute('stroke', stroke);
          const sw = child.getAttribute('android:strokeWidth');
          if (sw) path.setAttribute('stroke-width', sw);
        }

        const fillType = child.getAttribute('android:fillType');
        if (fillType === 'evenOdd') path.setAttribute('fill-rule', 'evenodd');

        targetParent.appendChild(path);
      }
    });
  };

  parseNode(vector, svg);
  return svg;
}

// 2. EPG-Daten vom Zapp-Backend abrufen (aktuelle Sendung)
async function fetchChannelEpg(channelId) {
  try {
    const res = await fetch(`${ZAPP_BACKEND_URL}${encodeURIComponent(channelId)}`);
    if (!res.ok) return null;
    const data = await res.json();
    const show = Array.isArray(data.shows) ? data.shows[0] : data.shows;
    if (show && show.title) {
      epgCache[channelId] = show;
      renderChannelEpg(channelId);
      if (isCurrentStreamLive && currentChannelId === channelId && !playerOverlay.classList.contains('hidden')) {
        updatePlayerEpg(show);
        scheduleNextPlayerEpgRefresh(channelId, show);
      }
      return show;
    }
  } catch (_) {
    // Stiller Fallback
  }
  return null;
}

function formatClockTime(isoOrTimestamp) {
  if (!isoOrTimestamp) return '';
  const d = new Date(isoOrTimestamp);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

function calculateProgressPercent(show) {
  if (!show || !show.startTime || !show.endTime) return 0;
  const start = new Date(show.startTime).getTime();
  const end = new Date(show.endTime).getTime();
  const now = Date.now();
  if (isNaN(start) || isNaN(end) || end <= start) return 0;
  return Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100));
}

function renderChannelEpg(channelId) {
  const entry = epgCards[channelId];
  if (!entry) return;

  const show = epgCache[channelId];
  const { rightCol, fallbackSubtitle, accentColor } = entry;

  if (!show) {
    rightCol.innerHTML = `
      <div class="epg-time">Live-Stream</div>
      <div class="epg-title">${escapeHtml(fallbackSubtitle)}</div>
      <div class="epg-subtitle"></div>
      <div class="epg-progress-track">
        <div class="epg-progress-fill" style="width: 0%; background-color: ${accentColor};"></div>
      </div>
    `;
    return;
  }

  const startStr = formatClockTime(show.startTime);
  const endStr = formatClockTime(show.endTime);
  const timeRange = startStr && endStr ? `${startStr} – ${endStr}` : 'Jetzt live';
  const pct = calculateProgressPercent(show).toFixed(1);

  rightCol.innerHTML = `
    <div class="epg-time">${escapeHtml(timeRange)}</div>
    <div class="epg-title">${escapeHtml(show.title)}</div>
    <div class="epg-subtitle">${escapeHtml(show.subtitle || '')}</div>
    <div class="epg-progress-track">
      <div class="epg-progress-fill" style="width: ${pct}%; background-color: ${accentColor};"></div>
    </div>
  `;
}

function refreshAllEpg() {
  Object.keys(epgCards).forEach((channelId) => {
    const show = epgCache[channelId];
    if (show && show.endTime && new Date(show.endTime).getTime() <= Date.now()) {
      fetchChannelEpg(channelId);
    } else {
      renderChannelEpg(channelId);
    }
  });
}

function updatePlayerEpg(show) {
  if (!show || !show.title) {
    if (playerEpgEl) playerEpgEl.textContent = '';
    return;
  }
  const startStr = formatClockTime(show.startTime);
  const endStr = formatClockTime(show.endTime);
  const timeRange = startStr && endStr ? `${startStr} – ${endStr} • ` : '';
  const subText = show.subtitle ? ` – ${show.subtitle}` : '';

  // Sendertitel oben und aktueller Sendungstitel im HUD
  playerTitle.textContent = currentChannelName
    ? `${currentChannelName}: ${show.title}`
    : show.title;

  if (playerEpgEl) {
    playerEpgEl.textContent = `${timeRange}${show.title}${subText}`;
  }
}

// Plant die automatische Aktualisierung exakt zum Ende der laufenden Sendung
function scheduleNextPlayerEpgRefresh(channelId, show) {
  clearTimeout(playerEpgTimer);
  if (!isCurrentStreamLive || !channelId || playerOverlay.classList.contains('hidden')) return;

  let delayMs = 60000;
  if (show && show.endTime) {
    const endMs = new Date(show.endTime).getTime();
    if (!isNaN(endMs)) {
      const diff = endMs - Date.now();
      // Kurz nach Sendungsende (+2 Sekunden Puffer, damit Backend bereits umgestellt hat) neu abrufen
      delayMs = diff > 0 ? Math.min(diff + 2000, 3600000) : 15000;
    }
  }

  playerEpgTimer = setTimeout(async () => {
    if (!isCurrentStreamLive || currentChannelId !== channelId || playerOverlay.classList.contains('hidden')) {
      return;
    }
    const updatedShow = await fetchChannelEpg(channelId);
    if (updatedShow) {
      updatePlayerEpg(updatedShow);
      showHud();
      scheduleNextPlayerEpgRefresh(channelId, updatedShow);
    } else {
      scheduleNextPlayerEpgRefresh(channelId, null);
    }
  }, delayMs);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// 3. MediathekViewWeb API Abfrage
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
            <div class="result-meta">${escapeHtml(item.channel)} • ${escapeHtml(item.topic)} • ${durationMin} Min.</div>
            <div class="result-title">${escapeHtml(item.title)}</div>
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
    if (e.key === 'Enter') performSearch();
  });
}

// 4. Video-Player, Untertitel-Steuerung & Timeshift-Balken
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

      timeLeftEl.textContent = `-${formatTime(windowLength)}`;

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

function disableAllSubtitles() {
  if (hls) hls.subtitleDisplay = false;
  if (video.textTracks) {
    for (let i = 0; i < video.textTracks.length; i++) {
      video.textTracks[i].mode = 'disabled';
    }
  }
  updateSubtitleButton();
}

function hasAvailableSubtitles() {
  const hlsTracks = hls && Array.isArray(hls.subtitleTracks) ? hls.subtitleTracks.length : 0;
  const domTracks = video.textTracks ? video.textTracks.length : 0;
  return hlsTracks > 0 || domTracks > 0;
}

function areSubtitlesActive() {
  if (hls && hls.subtitleDisplay && hls.subtitleTrack >= 0) return true;
  if (video.textTracks) {
    for (let i = 0; i < video.textTracks.length; i++) {
      if (video.textTracks[i].mode === 'showing') return true;
    }
  }
  return false;
}

function updateSubtitleButton() {
  if (!subtitleBtn) return;
  if (!hasAvailableSubtitles()) {
    subtitleBtn.textContent = 'UT: Keine';
    subtitleBtn.classList.remove('active');
    return;
  }
  const active = areSubtitlesActive();
  subtitleBtn.textContent = active ? 'UT: An' : 'UT: Aus';
  subtitleBtn.classList.toggle('active', active);
}

function toggleSubtitles() {
  if (!hasAvailableSubtitles()) {
    updateSubtitleButton();
    return;
  }

  const nextState = !areSubtitlesActive();

  if (hls && Array.isArray(hls.subtitleTracks) && hls.subtitleTracks.length > 0) {
    if (nextState) {
      const deIdx = hls.subtitleTracks.findIndex((t) => (t.lang || '').startsWith('de'));
      hls.subtitleTrack = deIdx >= 0 ? deIdx : 0;
      hls.subtitleDisplay = true;
    } else {
      hls.subtitleDisplay = false;
      hls.subtitleTrack = -1;
    }
  }

  if (video.textTracks) {
    for (let i = 0; i < video.textTracks.length; i++) {
      video.textTracks[i].mode = nextState && i === 0 ? 'showing' : 'disabled';
    }
  }

  updateSubtitleButton();
  showHud();
}

function setupPlayerControls() {
  video.addEventListener('timeupdate', updateTimelineUI);
  video.addEventListener('progress', updateTimelineUI);
  video.addEventListener('seeking', updateTimelineUI);

  if (video.textTracks) {
    video.textTracks.addEventListener('addtrack', (e) => {
      if (e.track) e.track.mode = 'disabled';
      updateSubtitleButton();
    });
    video.textTracks.addEventListener('change', updateSubtitleButton);
  }

  if (subtitleBtn) {
    subtitleBtn.addEventListener('click', toggleSubtitles);
  }
}

function clearExternalTracks() {
  video.querySelectorAll('track').forEach((t) => t.remove());
}

function playStream(url, title, isLive = false, channelId = null, subtitleUrl = '') {
  isCurrentStreamLive = isLive;
  currentChannelId = channelId;
  currentChannelName = isLive ? title : '';
  clearTimeout(playerEpgTimer);

  playerTitle.textContent = title;
  if (playerEpgEl) playerEpgEl.textContent = '';

  playerOverlay.classList.remove('hidden');
  updateTimelineUI();
  showHud();

  if (document.activeElement) document.activeElement.blur();

  if (hls) {
    hls.destroy();
    hls = null;
  }
  clearExternalTracks();

  if (subtitleUrl) {
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = 'Deutsch';
    track.srclang = 'de';
    track.src = subtitleUrl;
    track.default = false;
    video.appendChild(track);
  }

  if (url.includes('.m3u8') && Hls.isSupported()) {
    hls = new Hls({
      liveSyncDurationCount: 3,
      enableWebVTT: true,
      renderTextTracksNatively: true
    });
    hls.loadSource(url);
    hls.attachMedia(video);

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      disableAllSubtitles();
      video.play().catch(() => {});
    });

    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
      disableAllSubtitles();
    });

    hls.on(Hls.Events.ERROR, (_, data) => {
      if (data.fatal) {
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          if (playerEpgEl) {
            playerEpgEl.textContent = 'Stream konnte nicht geladen werden (ggf. CORS im Desktop-Browser)';
          }
          hls.startLoad();
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        }
      }
    });
  } else {
    video.src = url;
    disableAllSubtitles();
    video.play().catch(() => {});
  }

  updateSubtitleButton();

  // Aktuellen Sendungstitel im Livestream anzeigen & für das Sendungsende planen
  if (isLive && channelId) {
    const cachedShow = epgCache[channelId];
    if (cachedShow && (!cachedShow.endTime || new Date(cachedShow.endTime).getTime() > Date.now())) {
      updatePlayerEpg(cachedShow);
      scheduleNextPlayerEpgRefresh(channelId, cachedShow);
    } else {
      fetchChannelEpg(channelId);
    }
  }
}

function stopStream() {
  clearTimeout(playerEpgTimer);
  currentChannelId = null;
  currentChannelName = '';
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
  hudTimeout = setTimeout(() => {
    playerHud.classList.add('fade');
    if (document.activeElement === subtitleBtn) subtitleBtn.blur();
  }, 4500);
}

// 5. Tab-Wechsel & 2D-Raster-Navigation für Fernbedienung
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
  return Array.from(document.querySelectorAll('#sidebar .focusable, #content .focusable')).filter(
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
  const allItems = getVisibleFocusables();

  if (direction === 'ArrowRight' && current.closest('#sidebar')) {
    const contentItems = allItems.filter((el) => el.closest('#content'));
    if (contentItems.length > 0) {
      const cRect = current.getBoundingClientRect();
      const cCenterY = cRect.top + cRect.height / 2;
      let best = contentItems[0];
      let bestDist = Infinity;
      contentItems.forEach((el) => {
        const r = el.getBoundingClientRect();
        const dist = Math.abs((r.top + r.height / 2) - cCenterY) + r.left * 0.2;
        if (dist < bestDist) {
          bestDist = dist;
          best = el;
        }
      });
      return best;
    }
  }

  const items = allItems.filter((el) => el !== current);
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
    seekHoldStartTime = 0;
    seekHoldDirection = null;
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
    if (e.key === 'ArrowUp' && subtitleBtn) {
      e.preventDefault();
      subtitleBtn.focus();
    } else if (e.key === 'ArrowDown' && document.activeElement === subtitleBtn) {
      e.preventDefault();
      subtitleBtn.blur();
    } else if (e.key === 'Enter' || e.keyCode === 13) {
      e.preventDefault();
      if (document.activeElement === subtitleBtn) {
        toggleSubtitles();
      } else {
        video.paused ? video.play() : video.pause();
      }
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      if (!e.repeat || seekHoldDirection !== e.key) {
        seekHoldStartTime = Date.now();
        seekHoldDirection = e.key;
      }
      const heldDuration = Date.now() - seekHoldStartTime;
      const stepSeconds = heldDuration >= 2000 ? 60 : 15;
      video.currentTime += e.key === 'ArrowRight' ? stepSeconds : -stepSeconds;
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
    if (document.activeElement.tagName === 'INPUT' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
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
