const ZAPP_CHANNELS_URL = 'https://' + 'raw.githubusercontent.com/mediathekview/zapp/main/app/src/main/res/raw/channels.json';
const ZAPP_DRAWABLE_BASE = 'https://' + 'raw.githubusercontent.com/mediathekview/zapp/main/app/src/main/res/drawable/';
const MEDIATHEK_API_URL = 'https://' + 'mediathekviewweb.de/api/query';

let hls = null;
let hudTimeout = null;
let isCurrentStreamLive = false;
let seekHoldStartTime = 0;
let activeSeekDirection = null;

// DOM-Elemente
const video = document.getElementById('video-player');
const playerOverlay = document.getElementById('player-overlay');
const playerHud = document.getElementById('player-hud');
const playerTitle = document.getElementById('player-title');
const playerSubtitle = document.getElementById('player-subtitle');
const timeLeftEl = document.getElementById('player-time-left');
const timeRightEl = document.getElementById('player-time-right');
const progressFill = document.getElementById('progress-fill');
const progressThumb = document.getElementById('progress-thumb');

const DEFAULT_SUBTITLE = 'Links/Rechts: ±15 Sek. (gedrückt halten: 1 Min.) • OK: Pause/Play • Zurück: Beenden';

// Initialisierung
document.addEventListener('DOMContentLoaded', () => {
  loadChannels();
  setupNavigation();
  setupMediathekSearch();
  setupPlayerTimeline();
  updateFocusables();
});

// Android VectorDrawable XML aus dem Zapp-Repo laden und in echtes HTML-SVG umwandeln
async function loadZappVectorLogo(channelId, logoBox, fallbackName, accentColor) {
  const baseId = channelId.split('_')[0];
  const candidates = [channelId];
  if (baseId && baseId !== channelId) {
    candidates.push(baseId);
  }
  if (channelId === 'ard_alpha') candidates.push('alpha');
  if (channelId === 'das_erste') candidates.push('daserste');

  for (const id of candidates) {
    try {
      const res = await fetch(`${ZAPP_DRAWABLE_BASE}channel_logo_${id}.xml`);
      if (!res.ok) continue;
      const xmlText = await res.text();
      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(xmlText, 'text/xml');
      const vector = xmlDoc.querySelector('vector');
      if (!vector) continue;

      const vw = vector.getAttribute('android:viewportWidth') || '100';
      const vh = vector.getAttribute('android:viewportHeight') || '100';

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
      svg.setAttribute('class', 'channel-logo-img');

      const paths = xmlDoc.querySelectorAll('path');
      paths.forEach((p) => {
        const pathData = p.getAttribute('android:pathData');
        if (!pathData) return;

        const svgPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        svgPath.setAttribute('d', pathData);

        let fillColor = p.getAttribute('android:fillColor');
        if (fillColor) {
          // Android #AARRGGBB in CSS #RRGGBBAA wandeln
          if (fillColor.startsWith('#') && fillColor.length === 9) {
            fillColor = '#' + fillColor.slice(3) + fillColor.slice(1, 3);
          } else if (fillColor.startsWith('@color/')) {
            fillColor = '#ffffff';
          }
          svgPath.setAttribute('fill', fillColor);
        } else {
          svgPath.setAttribute('fill', '#ffffff');
        }

        const fillType = p.getAttribute('android:fillType');
        if (fillType === 'evenOdd') {
          svgPath.setAttribute('fill-rule', 'evenodd');
        }

        svg.appendChild(svgPath);
      });

      if (svg.children.length > 0) {
        logoBox.innerHTML = '';
        logoBox.appendChild(svg);
        return;
      }
    } catch (e) {
      // Nächsten Kandidaten testen
    }
  }

  logoBox.innerHTML = `<span class="channel-logo-badge" style="background:${accentColor}">${fallbackName}</span>`;
}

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

      const logoBox = document.createElement('div');
      logoBox.className = 'channel-logo-box';
      logoBox.innerHTML = `<span class="channel-logo-badge" style="background:${accentColor}">${channel.name}</span>`;

      loadZappVectorLogo(channel.id, logoBox, channel.name, accentColor);

      const infoBox = document.createElement('div');
      infoBox.innerHTML = `
        <div class="channel-name">${channel.name}</div>
        <div class="channel-subtitle">${channel.subtitle || 'Live-Stream'}</div>
      `;

      card.appendChild(logoBox);
      card.appendChild(infoBox);
      card.addEventListener('click', () => playStream(channel.stream_url, channel.name, true));
      grid.appendChild(card);
    });

    updateFocusables();
  } catch (err) {
    grid.innerHTML = 'Fehler beim Laden der Senderliste. Bitte Internetverbindung prüfen.';
  }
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

        row.addEventListener('click', () => playStream(videoUrl, `${item.channel}: ${item.title}`, false));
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

// 3. Video-Player & Positionsbalken (Timeshift bei Live-Streams)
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

      timeLeftEl.textContent = offsetBehindLive < 3 ? '-00:00' : `-${formatTime(offsetBehindLive)}`;
      timeRightEl.textContent = 'LIVE';
      timeRightEl.classList.toggle('is-live', offsetBehindLive < 5);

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
  video.addEventListener('error', () => {
    playerSubtitle.textContent = 'Fehler beim Laden des Videos (evtl. Browser-CORS oder Stream nicht verfügbar).';
    showHud();
  });
}

function playStream(url, title, isLive = false) {
  isCurrentStreamLive = isLive;
  playerTitle.textContent = title;
  playerSubtitle.textContent = DEFAULT_SUBTITLE;
  playerOverlay.classList.remove('hidden');
  updateTimelineUI();
  showHud();

  if (hls) {
    hls.destroy();
    hls = null;
  }

  if (url.includes('.m3u8') && typeof Hls !== 'undefined' && Hls.isSupported()) {
    hls = new Hls({
      liveSyncDurationCount: 3,
      enableWorker: true,
      maxBufferLength: 30
    });

    hls.on(Hls.Events.ERROR, (event, data) => {
      if (data.fatal) {
        switch (data.type) {
          case Hls.ErrorTypes.NETWORK_ERROR:
            playerSubtitle.textContent = `Netzwerk-/CORS-Fehler (${data.details}) – auf LG webOS TV ohne Browser-Sperre lauffähig.`;
            showHud();
            hls.startLoad();
            break;
          case Hls.ErrorTypes.MEDIA_ERROR:
            hls.recoverMediaError();
            break;
          default:
            playerSubtitle.textContent = `Stream konnte nicht gestartet werden (${data.details}).`;
            showHud();
            hls.destroy();
            break;
        }
      }
    });

    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      video.play().catch(() => {});
    });
  } else {
    video.src = url;
    video.play().catch(() => {});
  }
}

function stopStream() {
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
    (el) => el.offsetParent !== null
  );
}

function updateFocusables() {
  const items = getVisibleFocusables();
  if (items.length > 0 && !items.includes(document.activeElement)) {
    const firstContentItem = items.find((el) => el.closest('#content'));
    (firstContentItem || items[0]).focus();
  }
}

function findNext2DElement(current, direction) {
  const items = getVisibleFocusables().filter((el) => el !== current);
  if (!current || items.length === 0) return null;

  const cRect = current.getBoundingClientRect();
  const cCenterX = cRect.left + cRect.width / 2;
  const cCenterY = cRect.top + cRect.height / 2;

  // Sonderfall: Von der linken Seitenleiste nach rechts in den Hauptbereich wechseln
  if (direction === 'ArrowRight' && current.closest('#sidebar')) {
    const contentItems = items.filter((el) => el.closest('#content'));
    if (contentItems.length > 0) {
      let bestContent = null;
      let bestContentScore = Infinity;
      contentItems.forEach((el) => {
        const rect = el.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const score = (centerX - cCenterX) + Math.abs(centerY - cCenterY) * 1.5;
        if (score < bestContentScore) {
          bestContentScore = score;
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
    activeSeekDirection = null;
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
    if (e.key === 'Enter' || e.keyCode === 13) {
      e.preventDefault();
      video.paused ? video.play() : video.pause();
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      if (!e.repeat || activeSeekDirection !== e.key) {
        activeSeekDirection = e.key;
        seekHoldStartTime = Date.now();
      }
      const holdDurationMs = Date.now() - seekHoldStartTime;
      const stepSeconds = holdDurationMs >= 2000 ? 60 : 15;
      const delta = e.key === 'ArrowRight' ? stepSeconds : -stepSeconds;

      video.currentTime += delta;
      updateTimelineUI();
    }
    return;
  }

  // OK / Enter auf fokussiertem Element auslösen
  if (e.key === 'Enter' || e.keyCode === 13) {
    const active = document.activeElement;
    if (active && active.tagName !== 'INPUT' && active.classList.contains('focusable')) {
      e.preventDefault();
      active.click();
      return;
    }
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
