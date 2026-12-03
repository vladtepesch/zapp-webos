// 3. Video-Player, Untertitel & Positionsbalken
let activePlaybackProgressCallback = null;
let playbackIndicatorTimeout = null;
let playbackIsLoading = false;
let playerReturnFocus = null;
let timelineDragPointerId = null;

const playbackIndicator = document.getElementById('player-playback-indicator');
const playbackSymbol = document.getElementById('player-playback-symbol');

function updatePlaybackIndicator(isPlaying, loading, persistent = false) {
  clearTimeout(playbackIndicatorTimeout);
  playbackIsLoading = loading;
  playbackSymbol.src = isPlaying ? 'res/ui/play.svg' : 'res/ui/pause.svg';
  playbackIndicator.classList.toggle('loading', loading);
  playbackIndicator.classList.add('visible');

  if (!loading && !persistent) {
    playbackIndicatorTimeout = setTimeout(() => {
      if (!playbackIsLoading && !video.paused) {
        playbackIndicator.classList.remove('visible');
      }
    }, 1000);
  }
}

function hidePlaybackIndicator() {
  clearTimeout(playbackIndicatorTimeout);
  playbackIsLoading = false;
  playbackIndicator.classList.remove('visible', 'loading');
}

function setupPlaybackIndicator() {
  const updateLoadingState = () => {
    if (playerOverlay.classList.contains('hidden')) return;
    updatePlaybackIndicator(!video.paused, true, true);
  };

  video.addEventListener('loadstart', updateLoadingState);
  video.addEventListener('waiting', updateLoadingState);
  video.addEventListener('stalled', updateLoadingState);
  video.addEventListener('play', () => {
    if (!playerOverlay.classList.contains('hidden') && !video.paused) {
      updatePlaybackIndicator(true, playbackIsLoading, playbackIsLoading);
    }
  });
  video.addEventListener('playing', () => {
    if (!playerOverlay.classList.contains('hidden') && !video.paused) {
      updatePlaybackIndicator(true, false);
    }
  });
  video.addEventListener('canplay', () => {
    if (playbackIsLoading && !playerOverlay.classList.contains('hidden')) {
      updatePlaybackIndicator(!video.paused, false, video.paused);
    }
  });
  video.addEventListener('pause', () => {
    if (!playerOverlay.classList.contains('hidden') && video.paused) {
      updatePlaybackIndicator(false, false, true);
    }
  });
  video.addEventListener('error', hidePlaybackIndicator);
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

function reportPlaybackProgress(force = false, finished = false) {
  if (activePlaybackProgressCallback) {
    activePlaybackProgressCallback(video.currentTime, video.duration, force, finished);
  }
}

function updateTimelineUI() {
  if (playerOverlay.classList.contains('hidden')) return;

  if (isCurrentStreamLive) {
    if (video.seekable && video.seekable.length > 0) {
      const start = video.seekable.start(0);
      const liveEdge = video.seekable.end(video.seekable.length - 1);
      if (fixedRewindWindow <= 0) {
        fixedRewindWindow = Math.max(1, liveEdge - start);
      }
      const windowLength = fixedRewindWindow;
      const offsetBehindLive = Math.max(0, liveEdge - video.currentTime);

      timeLeftEl.textContent = `-${formatTime(windowLength)}`;

      if (offsetBehindLive < 5) {
        timeRightEl.textContent = 'LIVE';
        timeRightEl.classList.add('is-live');
      } else {
        timeRightEl.textContent = `-${formatTime(offsetBehindLive)}`;
        timeRightEl.classList.remove('is-live');
      }

      const playheadRatio = Math.min(1, Math.max(0, 1 - offsetBehindLive / windowLength));
      const playheadPct = playheadRatio * 100;
      progressTrack.setAttribute('aria-valuemax', String(windowLength));
      progressTrack.setAttribute('aria-valuenow', String(Math.round(windowLength * playheadRatio)));

      // Aktuelle Sendung im Timeshift-Fenster hervorheben
      const show = activeChannelId ? epgCache[activeChannelId] : null;
      let showStartPct = null;
      if (show && show.startTime) {
        const showStartMs = new Date(show.startTime).getTime();
        const elapsedShowSec = Math.max(0, (Date.now() - showStartMs) / 1000);
        const startRatio = Math.min(1, Math.max(0, 1 - elapsedShowSec / windowLength));
        showStartPct = startRatio * 100;
      }

      if (showStartPct !== null && showStartPct < 99.5) {
        progressShowHighlight.style.left = `${showStartPct.toFixed(2)}%`;
        progressShowHighlight.style.width = `${(100 - showStartPct).toFixed(2)}%`;
        progressShowMarker.style.left = `${showStartPct.toFixed(2)}%`;
        progressShowMarker.style.display = 'block';

        if (playheadPct <= showStartPct) {
          progressFillPre.style.width = `${playheadPct.toFixed(2)}%`;
          progressFillShow.style.width = '0%';
        } else {
          progressFillPre.style.width = `${showStartPct.toFixed(2)}%`;
          progressFillShow.style.left = `${showStartPct.toFixed(2)}%`;
          progressFillShow.style.width = `${(playheadPct - showStartPct).toFixed(2)}%`;
        }
      } else {
        progressShowHighlight.style.width = '0%';
        progressShowMarker.style.display = 'none';
        progressFillPre.style.width = `${playheadPct.toFixed(2)}%`;
        progressFillShow.style.width = '0%';
      }

      progressThumb.style.left = `${playheadPct.toFixed(2)}%`;
    } else {
      timeLeftEl.textContent = '-00:00';
      timeRightEl.textContent = 'LIVE';
      timeRightEl.classList.add('is-live');
      progressShowHighlight.style.width = '0%';
      progressShowMarker.style.display = 'none';
      progressFillPre.style.width = '100%';
      progressFillShow.style.width = '0%';
      progressThumb.style.left = '100%';
    }
  } else {
    const duration = video.duration || 0;
    const current = video.currentTime || 0;
    timeLeftEl.textContent = formatTime(current);
    timeRightEl.textContent = formatTime(duration);
    timeRightEl.classList.remove('is-live');

    progressShowHighlight.style.width = '0%';
    progressShowMarker.style.display = 'none';
    progressFillShow.style.width = '0%';

    const pct = duration > 0 ? Math.min(100, (current / duration) * 100).toFixed(2) : 0;
    progressTrack.setAttribute('aria-valuemax', String(duration));
    progressTrack.setAttribute('aria-valuenow', String(current));
    progressFillPre.style.width = `${pct}%`;
    progressThumb.style.left = `${pct}%`;
  }
}

function setupPlayerTimeline() {
  setupPlaybackIndicator();
  playerBackBtn.addEventListener('click', stopStream);
  video.addEventListener('click', () => {
    showHud();
    video.paused ? video.play() : video.pause();
  });
  playerOverlay.addEventListener('mousemove', showHud);

  const seekFromPointer = (event) => {
    const bounds = progressTrack.getBoundingClientRect();
    if (bounds.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));

    if (isCurrentStreamLive) {
      if (!video.seekable || video.seekable.length === 0) return;
      const liveEdge = video.seekable.end(video.seekable.length - 1);
      const seekStart = Math.max(
        video.seekable.start(0),
        liveEdge - (fixedRewindWindow > 0 ? fixedRewindWindow : liveEdge - video.seekable.start(0))
      );
      video.currentTime = seekStart + (liveEdge - seekStart) * ratio;
    } else if (Number.isFinite(video.duration) && video.duration > 0) {
      video.currentTime = video.duration * ratio;
    }

    updateTimelineUI();
  };
  progressTrack.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !event.isPrimary) return;
    timelineDragPointerId = event.pointerId;
    progressTrack.classList.add('dragging');
    playerOverlay.classList.add('timeline-dragging');
    seekFromPointer(event);
    showHud();
  });
  document.addEventListener('pointermove', (event) => {
    if (event.pointerId === timelineDragPointerId) seekFromPointer(event);
  });
  const endTimelineDrag = (event) => {
    if (event.pointerId !== timelineDragPointerId) return;
    timelineDragPointerId = null;
    progressTrack.classList.remove('dragging');
    playerOverlay.classList.remove('timeline-dragging');
  };
  document.addEventListener('pointerup', endTimelineDrag);
  document.addEventListener('pointercancel', endTimelineDrag);

  video.addEventListener('timeupdate', () => {
    updateTimelineUI();
    reportPlaybackProgress();
  });
  video.addEventListener('progress', updateTimelineUI);
  video.addEventListener('seeking', updateTimelineUI);
  video.addEventListener('seeked', () => reportPlaybackProgress(true));
  video.addEventListener('pause', () => reportPlaybackProgress(true));
  video.addEventListener('ended', () => {
    reportPlaybackProgress(true, true);
    activePlaybackProgressCallback = null;
  });
}

function setupPlayerSettings() {
  playerSettingsBtn.addEventListener('click', openPlayerSettings);
  playerSettingsCloseBtn.addEventListener('click', closePlayerSettings);
  playerSettingsOverlay.addEventListener('click', (event) => {
    if (event.target === playerSettingsOverlay) closePlayerSettings();
  });
}

function openPlayerSettings() {
  playerSettingsUserNavigated = false;
  renderPlayerSettings();
  playerSettingsOverlay.classList.remove('hidden');
  showHud();

  const firstOption = playerSettingsOverlay.querySelector('.player-setting-option.selected')
    || playerSettingsOverlay.querySelector('.player-setting-option');
  (firstOption || playerSettingsCloseBtn).focus();
}

function closePlayerSettings() {
  playerSettingsOverlay.classList.add('hidden');
  playerSettingsUserNavigated = false;
  showHud();
  playerSettingsBtn.focus();
}

function getHighestQualityLevelIndex() {
  if (!hls || !hls.levels || hls.levels.length === 0) return -1;

  let highestIndex = 0;
  for (let i = 1; i < hls.levels.length; i++) {
    const level = hls.levels[i];
    const highest = hls.levels[highestIndex];
    if ((level.height || 0) > (highest.height || 0)
      || ((level.height || 0) === (highest.height || 0) && (level.bitrate || 0) > (highest.bitrate || 0))) {
      highestIndex = i;
    }
  }
  return highestIndex;
}

function getDefaultQualitySelection() {
  const highestLevel = getHighestQualityLevelIndex();
  if (highestLevel < 0) return { levelIndex: -1, selectionValue: -1 };

  const preference = getSavedQuality();
  if (preference === 'auto') {
    return { levelIndex: highestLevel, selectionValue: -1 };
  }

  const maxHeight = Number(preference);
  let selectedIndex = -1;
  for (let i = 0; i < hls.levels.length; i++) {
    const level = hls.levels[i];
    const height = level.height || 0;
    if (height > maxHeight) continue;

    const selected = selectedIndex >= 0 ? hls.levels[selectedIndex] : null;
    if (!selected || height > (selected.height || 0)
      || (height === (selected.height || 0) && (level.bitrate || 0) > (selected.bitrate || 0))) {
      selectedIndex = i;
    }
  }

  if (selectedIndex < 0) {
    selectedIndex = 0;
    for (let i = 1; i < hls.levels.length; i++) {
      const level = hls.levels[i];
      const selected = hls.levels[selectedIndex];
      if ((level.height || 0) < (selected.height || 0)
        || ((level.height || 0) === (selected.height || 0) && (level.bitrate || 0) < (selected.bitrate || 0))) {
        selectedIndex = i;
      }
    }
  }

  return { levelIndex: selectedIndex, selectionValue: selectedIndex };
}

function formatQualityLabel(level) {
  const resolution = level.height
    ? `${level.height}p`
    : (level.width ? `${level.width}px` : 'Qualität');
  const bitrate = level.bitrate ? ` • ${Math.round(level.bitrate / 1000)} kb/s` : '';
  return `${resolution}${bitrate}`;
}

function getTrackOptionLabel(track, index, type) {
  const name = track.name || track.label || '';
  const language = track.lang || track.language || '';
  let label = name || language || `${type} ${index + 1}`;
  if (name && language && name.toLowerCase() !== language.toLowerCase()) {
    label += ` (${language})`;
  }
  return label;
}

function renderSettingOptions(containerId, group, options, selectedValue, unavailableMessage, onSelect) {
  const container = document.getElementById(containerId);
  container.innerHTML = '';

  if (options.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'player-setting-empty';
    empty.textContent = unavailableMessage;
    container.appendChild(empty);
    return;
  }

  options.forEach((option) => {
    const button = document.createElement('button');
    const selected = String(option.value) === String(selectedValue);
    button.className = `player-setting-option focusable${selected ? ' selected' : ''}`;
    button.textContent = option.label;
    button.dataset.settingGroup = group;
    button.dataset.settingValue = String(option.value);
    button.setAttribute('aria-pressed', String(selected));
    button.addEventListener('click', () => {
      playerSettingsUserNavigated = true;
      onSelect(option.value);
      showHud();
      renderPlayerSettings();
      focusPlayerSetting(group, option.value);
    });
    container.appendChild(button);
  });
}

function focusPlayerSetting(group, value) {
  const options = playerSettingsOverlay.querySelectorAll('.player-setting-option');
  for (let i = 0; i < options.length; i++) {
    if (options[i].dataset.settingGroup === group
      && options[i].dataset.settingValue === String(value)) {
      options[i].focus();
      return;
    }
  }
}

function renderPlayerSettings() {
  const qualityOptions = [];
  let selectedQuality = null;
  let qualityUnavailableMessage = 'Für diesen Stream nicht verfügbar';
  if (hls) {
    qualityUnavailableMessage = 'Qualitätsstufen werden geladen …';
    if (hls.levels && hls.levels.length > 0) {
      qualityOptions.push({ value: -1, label: 'Automatisch' });
      hls.levels
        .map((level, index) => ({ value: index, label: formatQualityLabel(level), level }))
        .sort((a, b) => (b.level.height || 0) - (a.level.height || 0)
          || (b.level.bitrate || 0) - (a.level.bitrate || 0))
        .forEach((option) => qualityOptions.push(option));
      selectedQuality = selectedQualityLevel === null ? hls.currentLevel : selectedQualityLevel;
    }
  }
  renderSettingOptions(
    'quality-options',
    'quality',
    qualityOptions,
    selectedQuality,
    qualityUnavailableMessage,
    (value) => {
      if (hls) {
        const selection = Number(value);
        if (selection === -1) {
          const highestLevel = getHighestQualityLevelIndex();
          selectedQualityLevel = -1;
          if (highestLevel >= 0) hls.currentLevel = highestLevel;
        } else {
          selectedQualityLevel = selection;
          hls.currentLevel = selection;
        }
      }
    }
  );

  const audioOptions = [];
  let selectedAudio = null;
  let audioUnavailableMessage = 'Kein Audiostream auswählbar';
  if (hls && hls.audioTracks && hls.audioTracks.length > 0) {
    audioOptions.push({ value: -1, label: 'Automatisch' });
    hls.audioTracks.forEach((track, index) => {
      audioOptions.push({ value: index, label: getTrackOptionLabel(track, index, 'Audio') });
    });
    selectedAudio = hls.audioTrack;
  } else if (video.audioTracks && video.audioTracks.length > 0) {
    for (let i = 0; i < video.audioTracks.length; i++) {
      audioOptions.push({
        value: i,
        label: getTrackOptionLabel(video.audioTracks[i], i, 'Audio')
      });
      if (video.audioTracks[i].enabled) selectedAudio = i;
    }
    if (selectedAudio === null) selectedAudio = 0;
  }
  renderSettingOptions(
    'audio-options',
    'audio',
    audioOptions,
    selectedAudio,
    audioUnavailableMessage,
    (value) => {
      const trackIndex = Number(value);
      if (hls && hls.audioTracks && hls.audioTracks.length > 0) {
        hls.audioTrack = trackIndex;
      } else if (video.audioTracks) {
        for (let i = 0; i < video.audioTracks.length; i++) {
          video.audioTracks[i].enabled = i === trackIndex;
        }
      }
    }
  );

  let selectedSubtitle = subtitlesEnabled ? selectedSubtitleTrack : -1;
  let subtitleTracks = [];
  if (hls && hls.subtitleTracks && hls.subtitleTracks.length > 0) {
    subtitleTracks = hls.subtitleTracks;
  } else if (video.textTracks && video.textTracks.length > 0) {
    subtitleTracks = Array.from(video.textTracks);
  }
  const subtitleOptions = subtitleTracks.length > 0
    ? [{ value: -1, label: 'Aus' }]
    : [];
  subtitleTracks.forEach((track, index) => {
    subtitleOptions.push({
      value: index,
      label: getTrackOptionLabel(track, index, 'Untertitel')
    });
  });
  renderSettingOptions(
    'subtitle-options',
    'subtitle',
    subtitleOptions,
    selectedSubtitle,
    'Keine Untertitel verfügbar',
    (value) => {
      const trackIndex = Number(value);
      subtitlesEnabled = trackIndex >= 0;
      if (subtitlesEnabled) selectedSubtitleTrack = trackIndex;
      localStorage.setItem(STORAGE_KEY_SUBTITLES, String(subtitlesEnabled));
      applySubtitleState();
    }
  );
}

function refreshOpenPlayerSettings() {
  if (playerSettingsOverlay.classList.contains('hidden')) return;

  const focused = document.activeElement;
  const group = focused.dataset ? focused.dataset.settingGroup : null;
  const value = focused.dataset ? focused.dataset.settingValue : null;
  renderPlayerSettings();
  if (playerSettingsUserNavigated && group && value !== null) {
    focusPlayerSetting(group, value);
    return;
  }

  const selectedQuality = playerSettingsOverlay.querySelector('#quality-options .selected');
  if (selectedQuality) {
    selectedQuality.focus();
  } else if (focused === playerSettingsCloseBtn) {
    playerSettingsCloseBtn.focus();
  }
}

function setupSubtitleButton() {
  subtitleBtn.addEventListener('click', () => {
    subtitlesEnabled = !subtitlesEnabled;
    localStorage.setItem(STORAGE_KEY_SUBTITLES, String(subtitlesEnabled));
    applySubtitleState();
    if (!playerSettingsOverlay.classList.contains('hidden')) renderPlayerSettings();
    showHud();
  });
}

function applySubtitleState() {
  if (hls) {
    hls.subtitleDisplay = subtitlesEnabled;
    if (hls.subtitleTracks && hls.subtitleTracks.length > 0) {
      if (selectedSubtitleTrack >= hls.subtitleTracks.length) selectedSubtitleTrack = 0;
      hls.subtitleTrack = subtitlesEnabled ? selectedSubtitleTrack : -1;
      subtitleBtn.textContent = subtitlesEnabled ? 'UT: An' : 'UT: Aus';
      subtitleBtn.classList.toggle('active', subtitlesEnabled);
      return;
    }
  }

  const tracks = video.textTracks;
  if (tracks && tracks.length > 0) {
    if (selectedSubtitleTrack >= tracks.length) selectedSubtitleTrack = 0;
    for (let i = 0; i < tracks.length; i++) {
      tracks[i].mode = subtitlesEnabled && i === selectedSubtitleTrack ? 'showing' : 'hidden';
    }
    subtitleBtn.textContent = subtitlesEnabled ? 'UT: An' : 'UT: Aus';
    subtitleBtn.classList.toggle('active', subtitlesEnabled);
  } else {
    subtitleBtn.textContent = 'UT: Keine';
    subtitleBtn.classList.remove('active');
  }
}

function parseTtmlTime(value) {
  const timestamp = value.trim();
  const clockMatch = timestamp.match(/^(\d+):(\d{2}):(\d{2})(?:\.(\d+))?$/);
  if (clockMatch) {
    const fraction = clockMatch[4] ? Number(`0.${clockMatch[4]}`) : 0;
    return Number(clockMatch[1]) * 3600
      + Number(clockMatch[2]) * 60
      + Number(clockMatch[3])
      + fraction;
  }

  const offsetMatch = timestamp.match(/^(\d+(?:\.\d+)?)(ms|h|m|s)$/);
  if (!offsetMatch) return null;

  const valueInUnits = Number(offsetMatch[1]);
  const unitMultipliers = { ms: 0.001, s: 1, m: 60, h: 3600 };
  return valueInUnits * unitMultipliers[offsetMatch[2]];
}

function formatVttTimestamp(seconds) {
  const totalMilliseconds = Math.round(seconds * 1000);
  const hours = Math.floor(totalMilliseconds / 3600000);
  const minutes = Math.floor((totalMilliseconds % 3600000) / 60000);
  const remainingMilliseconds = totalMilliseconds % 60000;
  const wholeSeconds = Math.floor(remainingMilliseconds / 1000);
  const milliseconds = remainingMilliseconds % 1000;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(wholeSeconds).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`;
}

function getTtmlParagraphText(paragraph) {
  function collectText(node) {
    if (node.nodeType === Node.TEXT_NODE) return node.nodeValue;
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    if (node.localName === 'br') return '\n';
    return Array.from(node.childNodes).map(collectText).join('');
  }

  return collectText(paragraph)
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function convertTtmlToVtt(ttml) {
  const ttmlDocument = new DOMParser().parseFromString(ttml, 'application/xml');
  if (ttmlDocument.querySelector('parsererror')) {
    throw new Error('Die TTML-Untertiteldatei enthält ungültiges XML.');
  }

  const cues = Array.from(ttmlDocument.getElementsByTagNameNS('*', 'p'))
    .map((paragraph) => {
      const begin = parseTtmlTime(paragraph.getAttribute('begin') || '');
      const endValue = paragraph.getAttribute('end');
      const durationValue = paragraph.getAttribute('dur');
      const duration = durationValue ? parseTtmlTime(durationValue) : null;
      const end = endValue
        ? parseTtmlTime(endValue)
        : duration !== null && begin !== null
          ? begin + duration
          : null;
      const text = getTtmlParagraphText(paragraph);

      if (begin === null || end === null || end <= begin || !text) return null;
      return `${formatVttTimestamp(begin)} --> ${formatVttTimestamp(end)} line:90% position:50% align:center\n${text}`;
    })
    .filter(Boolean);

  if (cues.length === 0) {
    throw new Error('Die TTML-Untertiteldatei enthält keine verwendbaren Cues.');
  }
  return `WEBVTT\n\n${cues.join('\n\n')}\n`;
}

async function loadExternalSubtitle(url, requestId) {
  try {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const content = await response.text();
    const trimmedContent = content.trimStart();
    const isWebVtt = /^WEBVTT(?:\s|$)/.test(trimmedContent);
    const isTtml = /(?:ttml|xml)/i.test(response.headers.get('content-type') || '')
      || /<(?:[\w.-]+:)?tt(?:\s|>)/i.test(trimmedContent);
    if (!isWebVtt && !isTtml) {
      throw new Error('Das Untertitelformat wird nicht unterstützt.');
    }

    const vtt = isTtml ? convertTtmlToVtt(content) : content;
    if (requestId !== subtitleLoadId) return;

    activeSubtitleObjectUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = 'Deutsch';
    track.srclang = 'de';
    track.src = activeSubtitleObjectUrl;
    track.addEventListener('load', () => {
      applySubtitleState();
      refreshOpenPlayerSettings();
    }, { once: true });
    track.addEventListener('error', () => {
      console.error(new Error('Die konvertierten externen Untertitel konnten nicht geladen werden.'));
      applySubtitleState();
      refreshOpenPlayerSettings();
    }, { once: true });
    video.appendChild(track);
    track.track.mode = subtitlesEnabled ? 'showing' : 'hidden';
  } catch (error) {
    if (requestId !== subtitleLoadId) return;
    console.error(new Error(`Externe Untertitel konnten nicht geladen werden: ${url}`), error);
    applySubtitleState();
    refreshOpenPlayerSettings();
  }
}

async function updatePlayerEpg(channelId) {
  if (!channelId || activeChannelId !== channelId) return;
  const show = await fetchChannelEpg(channelId);
  if (!show || activeChannelId !== channelId) return;

  playerTitle.textContent = `${activeChannelName}: ${show.title || 'Live-Stream'}`;
  const startStr = formatClock(show.startTime);
  const endStr = formatClock(show.endTime);
  const sub = show.subtitle ? ` • ${show.subtitle}` : '';
  playerEpgInfo.textContent = startStr && endStr ? `${startStr} – ${endStr}${sub}` : '';

  clearTimeout(epgRefreshTimer);
  if (show.endTime) {
    const delayMs = new Date(show.endTime).getTime() - Date.now() + 3000;
    if (delayMs > 5000 && delayMs < 6 * 3600 * 1000) {
      epgRefreshTimer = setTimeout(() => {
        updatePlayerEpg(channelId);
        showHud();
      }, delayMs);
    }
  }
}

function playStream(url, title, isLive = false, channelId = null, externalSubtitleUrl = null, playbackOptions = null) {
  if (playerOverlay.classList.contains('hidden')) {
    const activeElement = document.activeElement;
    playerReturnFocus = activeElement.classList.contains('focusable') ? activeElement : null;
  }

  reportPlaybackProgress(true);
  activePlaybackProgressCallback = null;
  const requestId = ++subtitleLoadId;
  const resumeAt = playbackOptions ? Math.max(0, Number(playbackOptions.resumeAt) || 0) : 0;
  isCurrentStreamLive = isLive;
  activeChannelId = channelId;
  activeChannelName = title;
  fixedRewindWindow = 0;
  selectedSubtitleTrack = 0;
  selectedQualityLevel = null;

  playerTitle.textContent = title;
  playerEpgInfo.textContent = '';
  subtitleBtn.textContent = subtitlesEnabled ? 'UT: An' : 'UT: Aus';
  subtitleBtn.classList.toggle('active', subtitlesEnabled);

  playerOverlay.classList.remove('hidden');
  updatePlaybackIndicator(false, true, true);
  updateTimelineUI();
  showHud();

  if (document.activeElement) {
    document.activeElement.blur();
  }

  if (hls) {
    hls.destroy();
    hls = null;
  }

  // Alte externe Track-Elemente entfernen
  video.querySelectorAll('track').forEach((t) => t.remove());
  if (activeSubtitleObjectUrl) {
    URL.revokeObjectURL(activeSubtitleObjectUrl);
    activeSubtitleObjectUrl = null;
  }

  if (externalSubtitleUrl) {
    loadExternalSubtitle(externalSubtitleUrl, requestId);
  }

  video.addEventListener('loadedmetadata', () => {
    if (resumeAt > 0 && Number.isFinite(video.duration) && video.duration > 0) {
      video.currentTime = Math.min(resumeAt, Math.max(0, video.duration - 1));
    }
    activePlaybackProgressCallback = playbackOptions
      && typeof playbackOptions.onProgress === 'function'
      ? playbackOptions.onProgress
      : null;
    applySubtitleState();
    refreshOpenPlayerSettings();
    reportPlaybackProgress(true);
  }, { once: true });

  if (url.includes('.m3u8') && Hls.isSupported()) {
    hls = new Hls({
      liveSyncDurationCount: 3,
      enableWebVTT: true,
      subtitleDisplay: subtitlesEnabled
    });
    hls.loadSource(url);
    hls.attachMedia(video);
    hls.on(Hls.Events.LEVEL_LOADED, (_, data) => {
      if (isCurrentStreamLive && fixedRewindWindow <= 0 && data.details?.totalduration) {
        fixedRewindWindow = Math.max(1, data.details.totalduration);
      }
    });
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      const defaultQuality = getDefaultQualitySelection();
      if (defaultQuality.levelIndex >= 0) {
        selectedQualityLevel = defaultQuality.selectionValue;
        hls.currentLevel = defaultQuality.levelIndex;
      }
      applySubtitleState();
      refreshOpenPlayerSettings();
      video.play();
    });
    hls.on(Hls.Events.LEVELS_UPDATED, refreshOpenPlayerSettings);
    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, refreshOpenPlayerSettings);
    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => {
      applySubtitleState();
      refreshOpenPlayerSettings();
    });
  } else {
    video.src = url;
    video.play();
  }

  if (isLive && channelId) {
    updatePlayerEpg(channelId);
  }
}

function stopStream() {
  clearTimeout(epgRefreshTimer);
  timelineDragPointerId = null;
  progressTrack.classList.remove('dragging');
  playerOverlay.classList.remove('timeline-dragging');
  subtitleLoadId++;
  activeChannelId = null;
  playerSettingsOverlay.classList.add('hidden');
  reportPlaybackProgress(true);
  activePlaybackProgressCallback = null;
  video.pause();
  hidePlaybackIndicator();
  video.querySelectorAll('track').forEach((t) => t.remove());
  if (activeSubtitleObjectUrl) {
    URL.revokeObjectURL(activeSubtitleObjectUrl);
    activeSubtitleObjectUrl = null;
  }
  video.removeAttribute('src');
  video.load();
  if (hls) {
    hls.destroy();
    hls = null;
  }
  playerOverlay.classList.add('hidden');

  const returnFocus = playerReturnFocus;
  playerReturnFocus = null;
  if (returnFocus && returnFocus.isConnected && returnFocus.offsetParent !== null) {
    returnFocus.focus();
    returnFocus.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } else {
    updateFocusables();
  }
}

function isHudVisible() {
  return !playerHud.classList.contains('fade');
}

function showHud() {
  playerHud.classList.remove('fade');
  clearTimeout(hudTimeout);
  if (!playerSettingsOverlay.classList.contains('hidden')) return;

  hudTimeout = setTimeout(hideHud, 4500);
}

function hideHud() {
  clearTimeout(hudTimeout);
  playerHud.classList.add('fade');
  if (playerHud.contains(document.activeElement)) {
    document.activeElement.blur();
  }
}
