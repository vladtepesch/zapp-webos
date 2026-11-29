const ZAPP_CHANNELS_URL = 'https://' + 'raw.githubusercontent.com/mediathekview/zapp/main/app/src/main/res/raw/channels.json';
const ZAPP_DRAWABLE_BASE = 'https://' + 'raw.githubusercontent.com/mediathekview/zapp/main/app/src/main/res/drawable/';
const MEDIATHEK_API_URL = 'https://' + 'mediathekviewweb.de/api/query';

let hls = null;
let hudTimeout = null;
let isCurrentStreamLive = false;
let seekHoldStartTime = 0;
let subtitlesEnabled = false;
const logoSvgCache = new Map();

// DOM-Elemente
const video = document.getElementById('video-player');
const playerOverlay = document.getElementById('player-overlay');
const playerHud = document.getElementById('player-hud');
const playerTitle = document.getElementById('player-title');
const playerSubtitleEl = document.getElementById('player-subtitle');
const subtitleToggleBtn = document.getElementById('subtitle-toggle-btn');
const timeLeftEl = document.getElementById('player-time-left');
const timeRightEl = document.getElementById('player-time-right');
const progressFill = document.getElementById('progress-fill');
const progressThumb = document.getElementById('progress-thumb');

const DEFAULT_PLAYER_HINT = 'Links/Rechts: Spulen • Hoch/Runter: UT-Schalter • OK: Pause/Play/UT • Zurück: Beenden';

// Initialisierung
document.addEventListener('DOMContentLoaded', () => {
  loadChannels();
  setupNavigation();
  setupMediathekSearch();
  setupPlayerTimeline();
  setupSubtitleControls();
  updateFocusables();
});

// Android Vector Drawable XML aus Zapp-Repo in echtes HTML-SVG konvertieren
function androidVectorToSvg(xmlText) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const vec = doc.querySelector('vector');
  if (!vec) return null;

  const vpWidth = vec.getAttribute('android:viewportWidth') || '100';
  const vpHeight = vec.getAttribute('android:viewportHeight') || '100';

  const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svgEl.setAttribute('viewBox', `0 0 ${vpWidth} ${vpHeight}`);

  function convertNode(androidNode, targetParent) {
    const tag = androidNode.localName;
    if (tag === 'group') {
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      const tx = androidNode.getAttribute('android:translateX') || 0;
      const ty = androidNode.getAttribute('android:translateY') || 0;
      const sx = androidNode.getAttribute('android:scaleX') || 1;
      const sy = androidNode.getAttribute('android:scaleY') || 1;
      const rot = androidNode.getAttribute('android:rotation') || 0;
      const px = androidNode.getAttribute('android:pivotX') || 0;
      const py = androidNode.getAttribute('android:pivotY') || 0;

      const transforms = [];
      if (tx !== 0 || ty !== 0) transforms.push(`translate(${tx}, ${ty})`);
      if (rot !== 0) transforms.push(`rotate(${rot}, ${px}, ${py})`);
      if (sx !== 1 || sy !== 1) transforms.push(`scale(${sx}, ${sy})`);
      if (transforms.length > 0) g.setAttribute('transform', transforms.join(' '));

      Array.from(androidNode.children).forEach((child) => convertNode(child, g));
      targetParent.appendChild(g);
    } else if (tag === 'path') {
      const pathData = androidNode.getAttribute('android:pathData');
      if (!pathData) return;

      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', pathData);

      const fill = androidNode.getAttribute('android:fillColor');
      if (fill && !fill.startsWith('@')) {
        path.setAttribute('fill', normalizeAndroidColor(fill));
      } else {
        path.setAttribute('fill', fill ? '#ffffff' : 'none');
      }

      const stroke = androidNode.getAttribute('android:strokeColor');
      if (stroke && !stroke.startsWith('@')) {
        path.setAttribute('stroke', normalizeAndroidColor(stroke));
      }

      const strokeWidth = androidNode.getAttribute('android:strokeWidth');
      if (strokeWidth) path.setAttribute('stroke-width', strokeWidth);

      const fillType = androidNode.getAttribute('android:fillType');
      if (fillType === 'evenOdd') path.setAttribute('fill-rule', 'evenodd');

      targetParent.appendChild(path);
    }
  }

  Array.from(vec.children).forEach((child) => convertNode(child, svgEl));
  return svgEl.outerHTML;
}

function normalizeAndroidColor(hex) {
  // Android nutzt oft #AARRGGBB statt #RRGGBBAA
  if (hex.startsWith('#') && hex.length === 9) {
    const a = hex.slice(1, 3);
    const rgb = hex.slice(3);
    return `#${rgb}${a}`;
  }
  return hex;
}

async function fetchZappChannelSvg(channelId) {
  if (logoSvgCache.has(channelId)) return logoSvgCache.get(channelId);

  const candidates = [
    `channel_logo_${channelId}.xml`,
    `channel_logo_${channelId.split('_')[0]}.xml`
  ];

  for (const fileName of candidates) {
    try {
      const res = await fetch(ZAPP_DRAWABLE_BASE + fileName);
      if (!res.ok) continue;
      const xmlText = await res.text();
      const svgMarkup = androidVectorToSvg(xmlText);
      if (svgMarkup) {
        logoSvgCache.set(channelId, svgMarkup);
        return svgMarkup;
      }
    } catch (_) {
      // Nächsten Kandidaten probieren
    }
  }

  logoSvgCache.set(channelId, null);
  return null;
}

// 1. Senderliste + Zapp-Vektor-Logos laden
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

      if (channel.id) {
        fetchZappChannelSvg(channel.id).then((svgMarkup) => {
          if (svgMarkup) {
            logoBox.innerHTML = `<div class="channel-logo-svg">${svgMarkup}</div>`;
          }
        });
      }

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

        row.addEventListener('click', () =>
          playStream(videoUrl, `${item.channel}: ${item.title}`, false, item.url_subtitle || null)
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

// 3. Untertitel-Steuerung (standardmäßig AUS, umschaltbar im Player-HUD)
function applySubtitleState() {
  const tracks = video.textTracks;
  let hasTracks = tracks && tracks.length > 0;

  if (hasTracks) {
    for (let i = 0; i < tracks.length; i++) {
      tracks[i].mode = subtitlesEnabled ? 'showing' : 'disabled';
    }
  }

  if (hls && Array.isArray(hls.subtitleTracks) && hls.subtitleTracks.length > 0) {
    hasTracks = true;
    hls.subtitleTrack = subtitlesEnabled ? 0 : -1;
    hls.subtitleDisplay = subtitlesEnabled;
  }

  if (!hasTracks) {
    subtitleToggleBtn.textContent = 'UT: Keine';
    subtitleToggleBtn.classList.remove('active');
    subtitleToggleBtn.classList.add('disabled');
  } else {
    subtitleToggleBtn.classList.remove('disabled');
    subtitleToggleBtn.textContent = subtitlesEnabled ? 'UT: An' : 'UT: Aus';
    subtitleToggleBtn.classList.toggle('active', subtitlesEnabled);
  }
}

function toggleSubtitles() {
  subtitlesEnabled = !subtitlesEnabled;
  applySubtitleState();
  showHud();
}

function setupSubtitleControls() {
  subtitleToggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleSubtitles();
  });

  if (video.textTracks) {
    video.textTracks.addEventListener('addtrack', () => {
      applySubtitleState();
    });
    video.textTracks.addEventListener('change', () => {
      // Verhindert, dass der Browser/HLS Untertitel automatisch wieder auf 'showing' setzt, wenn UT: Aus gewählt ist
      if (!subtitlesEnabled) {
        for (let i = 0; i < video.textTracks.length; i++) {
          if (video.textTracks[i].mode !== 'disabled') {
            video.textTracks[i].mode = 'disabled';
          }
        }
      }
    });
  }
}

// 4. Video-Player & Positionsbalken (Timeshift bei Live-Streams)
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
}

function playStream(url, title, isLive = false, subtitleUrl = null) {
  isCurrentStreamLive = isLive;
  playerTitle.textContent = title;
  playerSubtitleEl.textContent = DEFAULT_PLAYER_HINT;
  playerOverlay.classList.remove('hidden');

  // Vorherige externe Untertitel-Tracks entfernen
  video.querySelectorAll('track').forEach((t) => t.remove());

  if (subtitleUrl) {
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = 'Deutsch';
    track.srclang = 'de';
    track.src = subtitleUrl;
    track.default = false;
    video.appendChild(track);
  }

  applySubtitleState();
  updateTimelineUI();
  showHud();

  if (hls) {
    hls.destroy();
    hls = null;
  }

  if (url.includes('.m3u8') && Hls.isSupported()) {
    hls = new Hls({
      liveSyncDurationCount: 3,
      enableWorker: true,
      subtitleDisplay: subtitlesEnabled
    });

    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (data.fatal) {
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          playerSubtitleEl.textContent =
            'Stream konnte nicht geladen werden (im PC-Browser oft CORS-Blockade – läuft auf webOS TV).';
          hls.startLoad();
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          playerSubtitleEl.textContent = `Wiedergabefehler (${data.details})`;
        }
      }
    });

    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
      applySubtitleState();
    });

    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      applySubtitleState();
      video.play().catch(() => {});
    });
  } else {
    video.src = url;
    video.play().catch(() => {});
  }
}

function stopStream() {
  video.pause();
  video.querySelectorAll('track').forEach((t) => t.remove());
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
    if (document.activeElement === subtitleToggleBtn) {
      subtitleToggleBtn.blur();
    }
    playerHud.classList.add('fade');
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
  // Sonderfall: Von der linken Seitenleiste nach rechts direkt in den aktiven Inhaltsbereich springen
  if (direction === 'ArrowRight' && current.closest('#sidebar')) {
    const contentItems = Array.from(document.querySelectorAll('#content .focusable')).filter(
      (el) => el.offsetParent !== null
    );
    if (contentItems.length > 0) {
      const cCenterY = current.getBoundingClientRect().top + current.getBoundingClientRect().height / 2;
      let bestContentEl = contentItems[0];
      let bestDist = Infinity;

      contentItems.forEach((el) => {
        const rect = el.getBoundingClientRect();
        const centerY = rect.top + rect.height / 2;
        const score = rect.left + Math.abs(centerY - cCenterY) * 0.5;
        if (score < bestDist) {
          bestDist = score;
          bestContentEl = el;
        }
      });
      return bestContentEl;
    }
  }

  const items = getVisibleFocusables().filter((el) => el !== current);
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

  // Fallback: Wenn links im Content nichts mehr ist, zurück in die aktive Seitenleiste springen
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
      subtitleToggleBtn.focus();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (document.activeElement === subtitleToggleBtn) {
        subtitleToggleBtn.blur();
      }
    } else if (e.key === 'Enter' || e.keyCode === 13) {
      e.preventDefault();
      if (document.activeElement === subtitleToggleBtn) {
        toggleSubtitles();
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
      const direction = e.key === 'ArrowRight' ? 1 : -1;

      video.currentTime += direction * step;
      updateTimelineUI();
    }
    return;
  }

  // OK / Enter auf fokussiertem Element auslösen (wichtig für <div>-Karten)
  if (e.key === 'Enter' || e.keyCode === 13) {
    const active = document.activeElement;
    if (active && active.classList.contains('focusable') && active.tagName !== 'INPUT') {
      e.preventDefault();
      active.click();
    }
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
