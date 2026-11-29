const ZAPP_CHANNELS_URL = 'https://raw.githubusercontent.com/mediathekview/zapp/main/app/src/main/res/raw/channels.json';
const MEDIATHEK_API_URL = 'https://mediathekviewweb.de';

let hls = null;
let hudTimeout = null;
let currentFocusIndex = 0;

// DOM-Elemente
const video = document.getElementById('video-player');
const playerOverlay = document.getElementById('player-overlay');
const playerHud = document.getElementById('player-hud');
const playerTitle = document.getElementById('player-title');

// Initialisierung
document.addEventListener('DOMContentLoaded', () => {
  loadChannels();
  setupNavigation();
  setupMediathekSearch();
  updateFocusables();
});

// 1. Senderliste direkt aus dem mediathekview/zapp Repo laden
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
      if (channel.color) {
        card.style.borderLeft = `10px solid ${channel.color}`;
      }

      card.innerHTML = `
        <div class="channel-name">${channel.name}</div>
        <div class="channel-subtitle">${channel.subtitle || 'Live-Stream'}</div>
      `;

      card.addEventListener('click', () => playStream(channel.stream_url, channel.name));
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

        row.addEventListener('click', () => playStream(videoUrl, `${item.channel}: ${item.title}`));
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

// 3. Video-Player (HLS & MP4)
function playStream(url, title) {
  playerTitle.textContent = title;
  playerOverlay.classList.remove('hidden');
  showHud();

  if (hls) {
    hls.destroy();
    hls = null;
  }

  if (url.includes('.m3u8') && Hls.isSupported()) {
    hls = new Hls();
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(Hls.Events.MANIFEST_PARSED, () => video.play());
  } else {
    video.src = url;
    video.play();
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
  hudTimeout = setTimeout(() => playerHud.classList.add('fade'), 4000);
}

// 4. Tab-Wechsel & D-Pad Fernbedienungs-Steuerung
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
    if (e.key === 'Enter') {
      video.paused ? video.play() : video.pause();
    } else if (e.key === 'ArrowRight') {
      video.currentTime += 15;
    } else if (e.key === 'ArrowLeft') {
      video.currentTime -= 15;
    }
    return;
  }

  // Einfache D-Pad Navigation durch alle sichtbaren Elemente
  const items = getVisibleFocusables();
  const idx = items.indexOf(document.activeElement);
  if (idx === -1) return;

  if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
    e.preventDefault();
    const next = items[(idx + 1) % items.length];
    next.focus();
    next.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
    if (document.activeElement.tagName === 'INPUT') return;
    e.preventDefault();
    const prev = items[(idx - 1 + items.length) % items.length];
    prev.focus();
    prev.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
});
