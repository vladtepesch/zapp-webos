const ZAPP_CHANNELS_URL = 'https://' + 'raw.githubusercontent.com/mediathekview/zapp/main/app/src/main/res/raw/channels.json';
const ZAPP_DRAWABLE_BASE = 'https://' + 'raw.githubusercontent.com/mediathekview/zapp/main/app/src/main/res/drawable/';
const MEDIATHEK_API_URL = 'https://' + 'mediathekviewweb.de/api/query';

const STREAM_URL_OVERRIDES = {
  tagesschau24: 'https://' + 'tagesschau.akamaized.net/hls/live/2020115/tagesschau/tagesschau_1/master.m3u8',
  one: 'https://' + 'mcdn.one.ard.de/ardone/hls/master.m3u8'
};

let hls = null;
let hudTimeout = null;
let isCurrentStreamLive = false;
let seekHoldStartTime = 0;
let seekDirection = null;
let subtitlesEnabled = false;
let currentSubtitleTrackUrl = null;
let playerFocusTarget = 'video'; // 'video' | 'subtitles'

const video = document.getElementById('video-player');
const playerOverlay = document.getElementById('player-overlay');
const playerHud = document.getElementById('player-hud');
const playerTitle = document.getElementById('player-title');
const playerSubtitleEl = document.getElementById('player-subtitle');
const timeLeftEl = document.getElementById('player-time-left');
const timeRightEl = document.getElementById('player-time-right');
const progressFill = document.getElementById('progress-fill');
const progressThumb = document.getElementById('progress-thumb');
const subtitleBtn = document.getElementById('subtitle-toggle-btn');

document.addEventListener('DOMContentLoaded', () => {
  loadChannels();
  setupNavigation();
  setupMediathekSearch();
  setupPlayerTimeline();
  setupSubtitleControl();
  updateFocusables();
});

// --- 1. Senderliste & Original-Zapp-SVGs aus GitHub ---
async function loadChannels() {
  const grid = document.getElementById('channel-grid');
  try {
    const response = await fetch(ZAPP_CHANNELS_URL);
    const channels = await response.json();
    grid.innerHTML = '';

    channels.forEach((channel) => {
      if (!channel.stream_url) return;

      const streamUrl = STREAM_URL_OVERRIDES[channel.id] || channel.stream_url;
      const card = document.createElement('div');
      card.className = 'channel-card focusable';
      card.tabIndex = 0;

      const accentColor = channel.color || '#4da3ff';
      card.style.borderLeft = `10px solid ${accentColor}`;

      const logoBox = document.createElement('div');
      logoBox.className = 'channel-logo-box';
      logoBox.innerHTML = `<span class="channel-logo-badge" style="background:${accentColor}">${channel.name}</span>`;

      loadZappVectorLogo(channel, logoBox);

      const infoBox = document.createElement('div');
      infoBox.innerHTML = `
        <div class="channel-name">${channel.name}</div>
        <div class="channel-subtitle">${channel.subtitle || 'Live-Stream'}</div>
      `;

      card.appendChild(logoBox);
      card.appendChild(infoBox);
      card.addEventListener('click', () => playStream(streamUrl, channel.name, true, null));
      grid.appendChild(card);
    });

    updateFocusables();
  } catch (err) {
    grid.innerHTML = 'Fehler beim Laden der Senderliste. Bitte Internetverbindung prüfen.';
  }
}

async function loadZappVectorLogo(channel, container) {
  const candidates = [`channel_logo_${channel.id}.xml`];
  const baseId = channel.id.split('_')[0];
  if (baseId && baseId !== channel.id) {
    candidates.push(`channel_logo_${baseId}.xml`);
  }

  for (const fileName of candidates) {
    try {
      const res = await fetch(ZAPP_DRAWABLE_BASE + fileName);
      if (!res.ok) continue;
      const xmlText = await res.text();
      const svgEl = androidVectorToSvg(xmlText);
      if (svgEl) {
        container.innerHTML = '';
        container.appendChild(svgEl);
        return;
      }
    } catch (_) {
      // Fallback auf nächsten Kandidaten oder Badge
    }
  }
}

function androidVectorToSvg(xmlText) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const vector = doc.querySelector('vector');
  if (!vector) return null;

  const vw = vector.getAttribute('android:viewportWidth') || '100';
  const vh = vector.getAttribute('android:viewportHeight') || '100';

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
  svg.setAttribute('class', 'channel-logo-img');

  const convertNode = (xmlNode, svgParent) => {
    Array.from(xmlNode.children).forEach((child) => {
      if (child.tagName === 'group') {
        const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        const tx = child.getAttribute('android:translateX') || 0;
        const ty = child.getAttribute('android:translateY') || 0;
        const sx = child.getAttribute('android:scaleX') || 1;
        const sy = child.getAttribute('android:scaleY') || 1;
        const rot = child.getAttribute('android:rotation') || 0;
        g.setAttribute('transform', `translate(${tx},${ty}) rotate(${rot}) scale(${sx},${sy})`);
        convertNode(child, g);
        svgParent.appendChild(g);
      } else if (child.tagName === 'path') {
        const d = child.getAttribute('android:pathData');
        if (!d) return;
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', d);

        let fill = child.getAttribute('android:fillColor');
        if (fill && fill.startsWith('@')) fill = '#ffffff';
        if (fill) {
          if (fill.length === 9 && fill.startsWith('#')) {
            const alpha = parseInt(fill.slice(1, 3), 16) / 255;
            path.setAttribute('fill', '#' + fill.slice(3));
            path.setAttribute('fill-opacity', alpha.toFixed(2));
          } else {
            path.setAttribute('fill', fill);
          }
        } else {
          path.setAttribute('fill', 'none');
        }

        const stroke = child.getAttribute('android:strokeColor');
        const strokeWidth = child.getAttribute('android:strokeWidth');
        if (stroke && !stroke.startsWith('@')) {
          path.setAttribute('stroke', stroke);
          if (strokeWidth) path.setAttribute('stroke-width', strokeWidth);
        }

        const fillType = child.getAttribute('android:fillType');
        if (fillType === 'evenOdd') {
          path.setAttribute('fill-rule', 'evenodd');
        }

        svgParent.appendChild(path);
      }
    });
  };

  convertNode(vector, svg);
  return svg;
}

// --- 2. MediathekViewWeb API Abfrage ---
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
          playStream(videoUrl, `${item.channel}: ${item.title}`, false, item.url_subtitle || null);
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

// --- 3. Untertitel-Steuerung (HLS + WebVTT) ---
function setupSubtitleControl() {
  if (!subtitleBtn) return;
  subtitleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleSubtitles();
  });
}

function hasAvailableSubtitles() {
  const hasHlsSubs = hls && Array.isArray(hls.subtitleTracks) && hls.subtitleTracks.length > 0;
  const hasTextTracks = video.textTracks && video.textTracks.length > 0;
  return Boolean(currentSubtitleTrackUrl || hasHlsSubs || hasTextTracks);
}

function applySubtitleState() {
  if (hls && Array.isArray(hls.subtitleTracks) && hls.subtitleTracks.length > 0) {
    if (subtitlesEnabled) {
      const deIndex = hls.subtitleTracks.findIndex(
        (t) => (t.lang || '').toLowerCase().startsWith('de') || (t.name || '').toLowerCase().includes('deutsch')
      );
      hls.subtitleTrack = deIndex >= 0 ? deIndex : 0;
      hls.subtitleDisplay = true;
    } else {
      hls.subtitleDisplay = false;
      hls.subtitleTrack = -1;
    }
  }

  if (video.textTracks) {
    for (let i = 0; i < video.textTracks.length; i++) {
      video.textTracks[i].mode = subtitlesEnabled ? 'showing' : 'disabled';
    }
  }

  updateSubtitleButtonUI();
}

function toggleSubtitles() {
  if (!hasAvailableSubtitles()) {
    subtitlesEnabled = false;
    updateSubtitleButtonUI();
    return;
  }
  subtitlesEnabled = !subtitlesEnabled;
  applySubtitleState();
  showHud();
}

function updateSubtitleButtonUI() {
  if (!subtitleBtn) return;
  const available = hasAvailableSubtitles();
  if (!available) {
    subtitleBtn.textContent = 'UT: Keine';
    subtitleBtn.classList.remove('active');
    subtitleBtn.disabled = true;
  } else {
    subtitleBtn.disabled = false;
    subtitleBtn.textContent = subtitlesEnabled ? 'UT: An' : 'UT: Aus';
    subtitleBtn.classList.toggle('active', subtitlesEnabled);
  }
}

function clearExternalTracks() {
  Array.from(video.querySelectorAll('track')).forEach((t) => t.remove());
  currentSubtitleTrackUrl = null;
}

// --- 4. Video-Player & Positionsbalken ---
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

      // Links: maximale zurückspulbare Zeit als negativer Wert (z. B. -02:00:00)
      timeLeftEl.textContent = windowLength < 3 ? '-00:00' : `-${formatTime(windowLength)}`;

      // Rechts: rot LIVE, oder aktueller Versatz wenn zurückgespult wurde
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
  if (video.textTracks) {
    video.textTracks.addEventListener('addtrack', applySubtitleState);
  }
}

function playStream(url, title, isLive = false, subtitleUrl = null) {
  isCurrentStreamLive = isLive;
  playerTitle.textContent = title;
  playerSubtitleEl.textContent = 'Pfeil-Hoch: Untertitel • Links/Rechts: Spulen • OK: Pause/Play • Zurück: Beenden';
  playerOverlay.classList.remove('hidden');

  subtitlesEnabled = false;
  playerFocusTarget = 'video';
  if (subtitleBtn) subtitleBtn.blur();
  clearExternalTracks();

  if (subtitleUrl) {
    currentSubtitleTrackUrl = subtitleUrl;
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = 'Deutsch';
    track.srclang = 'de';
    track.src = subtitleUrl;
    track.default = false;
    video.appendChild(track);
  }

  updateSubtitleButtonUI();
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
      enableWebVTT: true,
      enableCEA708Captions: true,
      renderTextTracksNatively: true,
      manifestLoadingMaxRetry: 3,
      levelLoadingMaxRetry: 3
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

    hls.on(Hls.Events.ERROR, (_, data) => {
      if (data.fatal) {
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          playerSubtitleEl.textContent = 'Stream konnte nicht geladen werden (ggf. CORS im PC-Browser – läuft auf webOS TV).';
          hls.startLoad();
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          playerSubtitleEl.textContent = `Wiedergabefehler: ${data.details}`;
        }
      }
    });
  } else {
    video.src = url;
    video.play().catch(() => {});
    applySubtitleState();
  }
}

function stopStream() {
  video.pause();
  clearExternalTracks();
  video.removeAttribute('src');
  video.load();
  if (hls) {
    hls.destroy();
    hls = null;
  }
  subtitlesEnabled = false;
  playerFocusTarget = 'video';
  playerOverlay.classList.add('hidden');
}

function showHud() {
  playerHud.classList.remove('fade');
  clearTimeout(hudTimeout);
  hudTimeout = setTimeout(() => {
    playerHud.classList.add('fade');
    if (playerFocusTarget === 'subtitles' && subtitleBtn) {
      subtitleBtn.blur();
      playerFocusTarget = 'video';
    }
  }, 4500);
}

// --- 5. Tab-Wechsel & 2D-Raster-Navigation ---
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
  const items = getVisibleFocusables().filter((el) => el !== current);
  const cRect = current.getBoundingClientRect();
  const cCenterX = cRect.left + cRect.width / 2;
  const cCenterY = cRect.top + cRect.height / 2;

  if (direction === 'ArrowRight' && current.closest('#sidebar')) {
    const contentItems = items.filter((el) => el.closest('#content'));
    if (contentItems.length > 0) {
      let bestContentEl = null;
      let bestContentScore = Infinity;
      contentItems.forEach((el) => {
        const rect = el.getBoundingClientRect();
        const score = rect.left + Math.abs((rect.top + rect.height / 2) - cCenterY) * 0.5;
        if (score < bestContentScore) {
          bestContentScore = score;
          bestContentEl = el;
        }
      });
      return bestContentEl || contentItems[0];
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
    bestCandidate =
      document.querySelector('#sidebar .nav-btn.active') ||
      document.querySelector('#sidebar .nav-btn');
  }

  return bestCandidate;
}

document.addEventListener('keyup', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    seekHoldStartTime = 0;
    seekDirection = null;
  }
});

document.addEventListener('keydown', (e) => {
  const isBackKey =
    e.keyCode === 461 ||
    e.key === 'Escape' ||
    (e.key === 'Backspace' && document.activeElement.tagName !== 'INPUT');

  if (isBackKey) {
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
      if (subtitleBtn && !subtitleBtn.disabled) {
        playerFocusTarget = 'subtitles';
        subtitleBtn.focus();
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      playerFocusTarget = 'video';
      if (subtitleBtn) subtitleBtn.blur();
      return;
    }

    if (e.key === 'Enter' || e.keyCode === 13) {
      e.preventDefault();
      if (playerFocusTarget === 'subtitles' && subtitleBtn && !subtitleBtn.disabled) {
        toggleSubtitles();
      } else {
        video.paused ? video.play() : video.pause();
      }
      return;
    }

    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const now = Date.now();
      if (!e.repeat || seekDirection !== e.key) {
        seekHoldStartTime = now;
        seekDirection = e.key;
      }
      const heldMs = now - seekHoldStartTime;
      const stepSeconds = heldMs >= 2000 ? 60 : 15;

      video.currentTime += e.key === 'ArrowRight' ? stepSeconds : -stepSeconds;
      updateTimelineUI();
    }
    return;
  }

  // OK / Enter auf fokussiertem Element auslösen
  if (e.key === 'Enter' || e.keyCode === 13) {
    const active = document.activeElement;
    if (active && active.tagName !== 'INPUT' && active.tagName !== 'BUTTON') {
      e.preventDefault();
      active.click();
    }
    return;
  }

  // 2D-Navigation in Senderliste & Suche
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
    if (
      document.activeElement.tagName === 'INPUT' &&
      (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
    ) {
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
