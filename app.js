const ZAPP_CHANNELS_URL = 'https://raw.githubusercontent.com/mediathekview/zapp/main/app/src/main/res/raw/channels.json';
const MEDIATHEK_API_URL = 'https://mediathekviewweb.de/api/query';

// Offizielle Sender-Logos (Wikimedia Commons SVGs) als Ergaenzung zu Zapps Farb-Badges
const CHANNEL_LOGOS = {
  das_erste: 'https://upload.wikimedia.org/wikipedia/commons/5/56/Das_Erste-Logo_klein.svg',
  zdf: 'https://upload.wikimedia.org/wikipedia/commons/c/c1/ZDF_logo.svg',
  zdf_info: 'https://upload.wikimedia.org/wikipedia/commons/8/87/ZDFinfo_2011.svg',
  zdf_neo: 'https://upload.wikimedia.org/wikipedia/commons/c/cc/ZDFneo_2017.svg',
  arte: 'https://upload.wikimedia.org/wikipedia/commons/0/0e/Arte_Logo_2011.svg',
  dreisat: 'https://upload.wikimedia.org/wikipedia/commons/f/f2/3sat-Logo.svg',
  phoenix: 'https://upload.wikimedia.org/wikipedia/commons/4/45/Phoenix_Logo_2018.svg',
  kika: 'https://upload.wikimedia.org/wikipedia/commons/f/f5/KiKA_2012.svg',
  tagesschau24: 'https://upload.wikimedia.org/wikipedia/commons/6/68/Tagesschau24_Logo_2014.svg',
  one: 'https://upload.wikimedia.org/wikipedia/commons/4/4e/ARD_One_Logo_2016.svg',
  ard_alpha: 'https://upload.wikimedia.org/wikipedia/commons/4/4b/ARD-alpha_Logo_2014.svg',
  br_nord: 'https://upload.wikimedia.org/wikipedia/commons/9/98/BR_Fernsehen_2016.svg',
  br_sued: 'https://upload.wikimedia.org/wikipedia/commons/9/98/BR_Fernsehen_2016.svg',
  hr: 'https://upload.wikimedia.org/wikipedia/commons/7/7c/Hr-fernsehen_Logo_2016.svg',
  mdr_sachsen: 'https://upload.wikimedia.org/wikipedia/commons/6/64/MDR_Fernsehen_Logo_2017.svg',
  mdr_sachsen_anhalt: 'https://upload.wikimedia.org/wikipedia/commons/6/64/MDR_Fernsehen_Logo_2017.svg',
  mdr_thueringen: 'https://upload.wikimedia.org/wikipedia/commons/6/64/MDR_Fernsehen_Logo_2017.svg',
  ndr_hh: 'https://upload.wikimedia.org/wikipedia/commons/0/08/NDR_Dachmarke.svg',
  ndr_mv: 'https://upload.wikimedia.org/wikipedia/commons/0/08/NDR_Dachmarke.svg',
  ndr_nds: 'https://upload.wikimedia.org/wikipedia/commons/0/08/NDR_Dachmarke.svg',
  ndr_sh: 'https://upload.wikimedia.org/wikipedia/commons/0/08/NDR_Dachmarke.svg',
  rbb_berlin: 'https://upload.wikimedia.org/wikipedia/commons/7/79/Rbb_Fernsehen_Logo_2017.08.svg',
  rbb_brandenburg: 'https://upload.wikimedia.org/wikipedia/commons/7/79/Rbb_Fernsehen_Logo_2017.08.svg',
  sr: 'https://upload.wikimedia.org/wikipedia/commons/8/83/SR_Fernsehen_2016.svg',
  swr_bw: 'https://upload.wikimedia.org/wikipedia/commons/6/6f/SWR_Fernsehen_Logo.svg',
  swr_rp: 'https://upload.wikimedia.org/wikipedia/commons/6/6f/SWR_Fernsehen_Logo.svg',
  wdr: 'https://upload.wikimedia.org/wikipedia/commons/9/9b/WDR_Dachmarke.svg',
  dw: 'https://upload.wikimedia.org/wikipedia/commons/7/75/Deutsche_Welle_symbol_2012.svg',
  parlamentsfernsehen_1: 'https://upload.wikimedia.org/wikipedia/commons/b/b5/Deutscher_Bundestag_logo.svg'
};

let hls = null;
let hudTimeout = null;
let isCurrentStreamLive = false;

// Zustand fuer beschleunigtes Spulen nach 2 Sekunden Gedrueckthalten
let seekHoldKey = null;
let seekHoldStartTime = 0;

// DOM-Elemente
const video = document.getElementById('video-player');
const playerOverlay = document.getElementById('player-overlay');
const playerHud = document.getElementById('player-hud');
const playerTitle = document.getElementById('player-title');
const timeLeftEl = document.getElementById('player-time-left');
const timeRightEl = document.getElementById('player-time-right');
const progressFill = document.getElementById('progress-fill');
const progressThumb = document.getElementById('progress-thumb');

// Initialisierung
document.addEventListener('DOMContentLoaded', () => {
  loadChannels();
  setupNavigation();
  setupMediathekSearch();
  setupPlayerTimeline();
  updateFocusables();
});

// 1. Senderliste + Logos laden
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

      const logoUrl = CHANNEL_LOGOS[channel.id];
      if (logoUrl) {
        const img = document.createElement('img');
        img.className = 'channel-logo-img';
        img.src = logoUrl;
        img.alt = channel.name;
        img.onerror = () => {
          logoBox.innerHTML = `<span class="channel-logo-badge" style="background:${accentColor}">${channel.name}</span>`;
        };
        logoBox.appendChild(img);
      } else {
        logoBox.innerHTML = `<span class="channel-logo-badge" style="background:${accentColor}">${channel.name}</span>`;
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
    grid.innerHTML = 'Fehler beim Laden der Senderliste. Bitte Internetverbindung pruefen.';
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
    if (e.key === 'Enter' || e.keyCode === 13) performSearch();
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
}

function playStream(url, title, isLive = false) {
  isCurrentStreamLive = isLive;
  playerTitle.textContent = title;
  playerOverlay.classList.remove('hidden');
  updateTimelineUI();
  showHud();

  if (hls) {
    hls.destroy();
    hls = null;
  }

  if (url.includes('.m3u8') && Hls.isSupported()) {
    hls = new Hls({
      liveSyncDurationCount: 3
    });
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => video.play());
  } else {
    video.src = url;
    video.play();
  }
}

function stopStream() {
  seekHoldKey = null;
  seekHoldStartTime = 0;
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

// 4. Tab-Wechsel & 2D-Raster-Navigation fuer Fernbedienung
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
    const contentItem = items.find((el) => el.closest('#content'));
    (contentItem || items[0]).focus();
  }
}

function findNext2DElement(current, direction) {
  const items = getVisibleFocusables().filter((el) => el !== current);
  const cRect = current.getBoundingClientRect();
  const cCenterX = cRect.left + cRect.width / 2;
  const cCenterY = cRect.top + cRect.height / 2;

  // Spezialfall: Von der linken Seitenleiste nach rechts in den aktiven Inhaltsbereich wechseln
  if (direction === 'ArrowRight' && current.closest('#sidebar')) {
    const contentItems = items.filter((el) => el.closest('#content'));
    if (contentItems.length > 0) {
      let bestContentEl = null;
      let bestContentScore = Infinity;

      contentItems.forEach((el) => {
        const rect = el.getBoundingClientRect();
        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        const score = (centerX - cCenterX) + Math.abs(centerY - cCenterY) * 1.5;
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

  // Fallback: Links im Content -> zurueck in die Seitenleiste
  if (!bestCandidate && direction === 'ArrowLeft' && !current.closest('#sidebar')) {
    bestCandidate =
      document.querySelector('#sidebar .nav-btn.active') ||
      document.querySelector('#sidebar .nav-btn');
  }

  return bestCandidate;
}

document.addEventListener('keyup', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    seekHoldKey = null;
    seekHoldStartTime = 0;
  }
});

document.addEventListener('keydown', (e) => {
  const activeEl = document.activeElement;

  // LG webOS Zurueck-Taste (461) oder Escape/Backspace
  if (
    e.keyCode === 461 ||
    e.key === 'Escape' ||
    (e.key === 'Backspace' && activeEl && activeEl.tagName !== 'INPUT')
  ) {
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
      const now = Date.now();
      if (!e.repeat || seekHoldKey !== e.key) {
        seekHoldKey = e.key;
        seekHoldStartTime = now;
      }

      const holdDurationMs = now - seekHoldStartTime;
      const stepSeconds = holdDurationMs >= 2000 ? 60 : 15;
      const delta = e.key === 'ArrowRight' ? stepSeconds : -stepSeconds;

      video.currentTime += delta;
      updateTimelineUI();
    }
    return;
  }

  // OK / Enter auf fokussiertem Element ausloesen
  if (e.key === 'Enter' || e.keyCode === 13) {
    if (activeEl && activeEl.classList.contains('focusable') && activeEl.tagName !== 'INPUT') {
      e.preventDefault();
      activeEl.click();
    }
    return;
  }

  // 2D-Navigation
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
    if (activeEl && activeEl.tagName === 'INPUT' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      return;
    }
    e.preventDefault();
    const nextEl = findNext2DElement(activeEl || document.body, e.key);
    if (nextEl) {
      nextEl.focus();
      nextEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }
});
