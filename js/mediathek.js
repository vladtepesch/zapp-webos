const MEDIATHEK_HISTORY_KEY = 'zapp_webos_mediathek_history';
const MEDIATHEK_HISTORY_LIMIT = 50;

function getMediathekHistory() {
  try {
    const history = JSON.parse(localStorage.getItem(MEDIATHEK_HISTORY_KEY)) || [];
    return Array.isArray(history)
      ? history.filter((entry) => entry && typeof entry.videoUrl === 'string' && entry.videoUrl)
      : [];
  } catch (error) {
    return [];
  }
}

function saveMediathekHistory(history) {
  localStorage.setItem(MEDIATHEK_HISTORY_KEY, JSON.stringify(history));
}

function formatMediathekHistoryDate(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.toLocaleDateString('de-DE')} ${date.toLocaleTimeString('de-DE', {
    hour: '2-digit',
    minute: '2-digit'
  })}`;
}

function renderMediathekHistory() {
  const container = document.getElementById('mediathek-history');
  if (!container) return;

  const history = getMediathekHistory()
    .sort((a, b) => (b.lastWatchedAt || 0) - (a.lastWatchedAt || 0));
  container.textContent = '';

  if (history.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'history-empty';
    empty.textContent = 'Noch keine Sendungen im Verlauf.';
    container.appendChild(empty);
    return;
  }

  history.forEach((entry) => {
    const duration = Number(entry.duration) || 0;
    const currentTime = Math.min(Number(entry.currentTime) || 0, duration || Infinity);
    const percent = duration > 0
      ? Math.min(100, Math.max(0, (currentTime / duration) * 100))
      : 0;

    const row = document.createElement('div');
    row.className = 'result-item history-item focusable';
    row.tabIndex = 0;
    row.setAttribute(
      'aria-label',
      `${entry.title}, ${formatTime(currentTime)} von ${duration > 0 ? formatTime(duration) : 'unbekannt'}, fortsetzen`
    );

    const main = document.createElement('div');
    main.className = 'history-item-main';

    const meta = document.createElement('div');
    meta.className = 'result-meta';
    const details = [entry.channel, entry.topic].filter(Boolean);
    meta.textContent = details.join(' • ');
    if (details.length) {
      meta.appendChild(document.createTextNode(' • '));
    }
    const watchedDate = document.createElement('span');
    watchedDate.className = 'history-watched-date';
    watchedDate.textContent = `(gesehen am ${formatMediathekHistoryDate(entry.lastWatchedAt)})`;
    meta.appendChild(watchedDate);

    const title = document.createElement('div');
    title.className = 'result-title';
    title.textContent = entry.title;

    const progress = document.createElement('div');
    progress.className = 'history-progress';

    const progressLabel = document.createElement('div');
    progressLabel.className = 'history-progress-label';
    progressLabel.textContent = entry.completed
      ? 'Abgespielt · zum Neustart auswählen'
      : `${formatTime(currentTime)} / ${duration > 0 ? formatTime(duration) : 'Länge unbekannt'}`;

    const progressTrack = document.createElement('div');
    progressTrack.className = 'history-progress-track';
    progressTrack.setAttribute('aria-hidden', 'true');

    const progressFill = document.createElement('div');
    progressFill.className = 'history-progress-fill';
    progressFill.style.width = `${entry.completed ? 100 : percent}%`;
    progressTrack.appendChild(progressFill);
    progress.appendChild(progressLabel);
    progress.appendChild(progressTrack);

    main.appendChild(meta);
    main.appendChild(title);
    main.appendChild(progress);
    row.appendChild(main);
    row.addEventListener('click', () => {
      row.focus();
      const resumeAt = entry.completed ? 0 : currentTime;
      startMediathekPlayback(entry, resumeAt);
    });
    container.appendChild(row);
  });
}

function clearMediathekHistory() {
  localStorage.removeItem(MEDIATHEK_HISTORY_KEY);
  renderMediathekHistory();
  updateFocusables();
}

function switchMediathekTab(tabName) {
  const isHistory = tabName === 'history';
  document.querySelectorAll('.mediathek-tab').forEach((tab) => {
    const selected = tab.dataset.mediathekTab === tabName;
    tab.classList.toggle('active', selected);
    tab.setAttribute('aria-selected', String(selected));
  });

  document.getElementById('mediathek-panel-search').hidden = isHistory;
  document.getElementById('mediathek-panel-history').hidden = !isHistory;
  if (isHistory) renderMediathekHistory();
}

function createMediathekProgressHandler(videoUrl) {
  let lastSavedAt = 0;

  return (currentTime, duration, force, finished) => {
    const now = Date.now();
    if (!force && now - lastSavedAt < 5000) return;
    lastSavedAt = now;

    const history = getMediathekHistory();
    const entry = history.find((item) => item.videoUrl === videoUrl);
    if (!entry) return;

    const actualDuration = Number.isFinite(duration) && duration > 0
      ? duration
      : Number(entry.duration) || 0;
    const actualTime = Number.isFinite(currentTime) ? Math.max(0, currentTime) : 0;
    entry.duration = actualDuration;
    entry.currentTime = finished && actualDuration > 0
      ? actualDuration
      : Math.min(actualTime, actualDuration || Infinity);
    entry.completed = Boolean(finished);
    entry.lastWatchedAt = now;

    history.sort((a, b) => (b.lastWatchedAt || 0) - (a.lastWatchedAt || 0));
    saveMediathekHistory(history.slice(0, MEDIATHEK_HISTORY_LIMIT));
  };
}

function startMediathekPlayback(item, resumeAt) {
  const history = getMediathekHistory();
  const previous = history.find((entry) => entry.videoUrl === item.videoUrl);
  const duration = Number(item.duration) || Number(previous && previous.duration) || 0;
  const entry = {
    ...previous,
    ...item,
    duration,
    currentTime: Math.max(0, Number(resumeAt) || 0),
    completed: false,
    lastWatchedAt: Date.now()
  };
  const updatedHistory = [
    entry,
    ...history.filter((candidate) => candidate.videoUrl !== entry.videoUrl)
  ].slice(0, MEDIATHEK_HISTORY_LIMIT);
  saveMediathekHistory(updatedHistory);

  const playbackTitle = entry.channel ? `${entry.channel}: ${entry.title}` : entry.title;
  playStream(entry.videoUrl, playbackTitle, false, null, entry.subtitleUrl || null, {
    resumeAt: entry.currentTime,
    onProgress: createMediathekProgressHandler(entry.videoUrl)
  });
}

function setupMediathekSearch() {
  const input = document.getElementById('search-input');
  const btn = document.getElementById('search-btn');
  const resultsContainer = document.getElementById('mediathek-results');
  const performSearch = async () => {
    const queryText = input.value.trim();
    if (!queryText) return;

    resultsContainer.textContent = 'Suche in Mediatheken...';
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
      if (!response.ok) throw new Error(`Mediathek-Suche fehlgeschlagen (${response.status})`);
      const data = await response.json();
      const items = data.result?.results || [];

      resultsContainer.textContent = '';
      if (items.length === 0) {
        resultsContainer.textContent = 'Keine Sendungen gefunden.';
        return;
      }

      items.forEach((item) => {
        const videoUrl = item.url_video_hd || item.url_video;
        if (!videoUrl) return;

        const record = {
          videoUrl,
          title: item.title || 'Unbekannte Sendung',
          channel: item.channel || '',
          topic: item.topic || '',
          subtitleUrl: item.url_subtitle || null,
          duration: Number(item.duration) || 0
        };
        const row = document.createElement('div');
        row.className = 'result-item focusable';
        row.tabIndex = 0;

        const details = document.createElement('div');
        const meta = document.createElement('div');
        meta.className = 'result-meta';
        meta.textContent = `${record.channel} • ${record.topic} • ${Math.round(record.duration / 60)} Min.`;

        const title = document.createElement('div');
        title.className = 'result-title';
        title.textContent = record.title;
        details.appendChild(meta);
        details.appendChild(title);
        row.appendChild(details);
        row.addEventListener('click', () => {
          row.focus();
          startMediathekPlayback(record, 0);
        });
        resultsContainer.appendChild(row);
      });
      updateFocusables();
    } catch (error) {
      console.error(error);
      resultsContainer.textContent = 'Fehler bei der Mediathek-Abfrage.';
    }
  };

  document.querySelectorAll('.mediathek-tab').forEach((tab) => {
    tab.addEventListener('click', () => switchMediathekTab(tab.dataset.mediathekTab));
  });
  document.getElementById('clear-mediathek-history-btn')
    .addEventListener('click', clearMediathekHistory);
  renderMediathekHistory();
  btn.addEventListener('click', performSearch);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') performSearch();
  });
}
