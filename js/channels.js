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
    const logoBox = createChannelLogo(channel, accentColor);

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
    card.addEventListener('click', () => {
      card.focus();
      playStream(channel.stream_url, channel.name, true, channel.id);
    });
    grid.appendChild(card);

    fetchChannelEpg(channel.id, rightCol);
  });

  updateFocusables();
}

function createChannelLogo(channel, accentColor = channel.color || '#303f9f') {
  const logoBox = document.createElement('div');
  logoBox.className = 'channel-logo-box';

  const baseId = channel.id.split('_')[0];
  const primaryLogo = `res/channel_logos/${channel.logo_name}.svg`;
  const fallbackLogo = `res/channel_logos/channel_logo_${baseId}.svg`;
  const img = document.createElement('img');
  img.className = 'channel-logo-img';
  img.src = primaryLogo;
  img.alt = channel.name;
  img.onerror = () => {
    if (img.src.endsWith(primaryLogo) && fallbackLogo !== primaryLogo) {
      img.src = fallbackLogo;
      return;
    }

    const badge = document.createElement('span');
    badge.className = 'channel-logo-badge';
    badge.style.background = accentColor;
    badge.textContent = channel.name;
    logoBox.innerHTML = '';
    logoBox.appendChild(badge);
  };
  logoBox.appendChild(img);
  return logoBox;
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
