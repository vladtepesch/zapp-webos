function scrollContentToBoundary(direction) {
  const content = document.getElementById('content');
  content.scrollTop = direction === 'ArrowDown' ? content.scrollHeight : 0;
}

function scrollInfoContent(direction) {
  const content = document.getElementById('content');
  const amount = Math.max(180, Math.round(content.clientHeight * 0.65));
  content.scrollTop += direction === 'ArrowDown' ? amount : -amount;
}

// 4. Tab-Wechsel & 2D-Raster-Navigation für Fernbedienung
function setupNavigation() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));

      btn.classList.add('active');
      const view = document.getElementById(`view-${btn.dataset.tab}`);
      view.classList.add('active');
      if (!focusFirstInView(view)) updateFocusables();
    });
  });
}

function getVisibleFocusables() {
  return Array.from(document.querySelectorAll('.focusable')).filter(
    (el) => el.offsetParent !== null
  );
}

function focusFirstInView(view) {
  const firstItem = getVisibleFocusables().find((item) => view.contains(item));
  if (!firstItem) return false;

  firstItem.focus();
  firstItem.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  return true;
}

function shouldCenterChannelCard(current, next, direction) {
  if (
    !current.classList.contains('channel-card')
    || !next.classList.contains('channel-card')
    || !['ArrowUp', 'ArrowDown'].includes(direction)
  ) {
    return false;
  }

  const content = document.getElementById('content');
  const contentRect = content.getBoundingClientRect();
  const centerY = contentRect.top + content.clientTop + content.clientHeight / 2;
  const nextRect = next.getBoundingClientRect();
  const nextCenterY = nextRect.top + nextRect.height / 2;
  return direction === 'ArrowDown' ? nextCenterY >= centerY : nextCenterY <= centerY;
}

function centerChannelCard(card) {
  const content = document.getElementById('content');
  const contentRect = content.getBoundingClientRect();
  const centerY = contentRect.top + content.clientTop + content.clientHeight / 2;
  const cardRect = card.getBoundingClientRect();
  const cardCenterY = cardRect.top + cardRect.height / 2;
  const startScrollTop = content.scrollTop;
  const targetScrollTop = Math.max(
    0,
    Math.min(
      content.scrollHeight - content.clientHeight,
      startScrollTop + cardCenterY - centerY
    )
  );

  if (channelScrollAnimationFrame !== null) {
    cancelAnimationFrame(channelScrollAnimationFrame);
    channelScrollAnimationFrame = null;
  }

  if (document.hidden || targetScrollTop === startScrollTop) {
    content.scrollTop = targetScrollTop;
    return;
  }

  const duration = 250;
  let startTime = null;
  const animate = (time) => {
    if (startTime === null) startTime = time;
    const progress = Math.min(1, (time - startTime) / duration);
    const easedProgress = 1 - (1 - progress) ** 2;
    content.scrollTop = startScrollTop + (targetScrollTop - startScrollTop) * easedProgress;

    if (progress < 1) {
      channelScrollAnimationFrame = requestAnimationFrame(animate);
    } else {
      channelScrollAnimationFrame = null;
    }
  };

  channelScrollAnimationFrame = requestAnimationFrame(animate);
}

function updateFocusables() {
  const items = getVisibleFocusables();
  if (items.length > 0 && !items.includes(document.activeElement)) {
    items[0].focus();
  }
}

function findNext2DElement(current, direction) {
  const allVisible = getVisibleFocusables();
  const items = allVisible.filter((el) => el !== current);
  const cRect = current.getBoundingClientRect();
  const cCenterX = cRect.left + cRect.width / 2;
  const cCenterY = cRect.top + cRect.height / 2;
  const softwarePanel = document.querySelector('#view-info.active #info-panel-software.active');

  if (
    current.dataset.tab === 'info'
    && direction === 'ArrowDown'
    && document.getElementById('view-info').classList.contains('active')
  ) {
    return document.querySelector('#view-info .info-tab.active');
  }

  if (
    current.classList.contains('info-tab')
    && direction === 'ArrowDown'
    && softwarePanel
  ) {
    return softwarePanel.querySelector('.software-project-button, .software-license-toggle');
  }

  const licenseEntry = current.closest('.software-license-entry');
  if (softwarePanel && licenseEntry) {
    const entries = Array.from(softwarePanel.querySelectorAll('.software-license-entry'));
    const entryIndex = entries.indexOf(licenseEntry);
    const isProjectLink = current.classList.contains('software-project-button');
    const isLicenseToggle = current.classList.contains('software-license-toggle');

    if (isProjectLink && direction === 'ArrowRight') {
      return licenseEntry.querySelector('.software-license-toggle');
    }
    if (isLicenseToggle && direction === 'ArrowLeft') {
      return licenseEntry.querySelector('.software-project-button')
        || softwarePanel.querySelector('.software-license-toggle');
    }
    if (direction === 'ArrowDown' && entryIndex < entries.length - 1) {
      return entries[entryIndex + 1].querySelector('.software-project-button, .software-license-toggle');
    }
    if (direction === 'ArrowUp') {
      if (entryIndex > 0) {
        return entries[entryIndex - 1].querySelector('.software-license-toggle, .software-project-button');
      }
      return document.querySelector('#info-tab-software');
    }
  }

  if (current.dataset.tab === 'info' && direction === 'ArrowRight') {
    return document.querySelector('#sidebar .nav-btn[data-tab="settings"]');
  }
  if (current.dataset.tab === 'settings' && direction === 'ArrowLeft') {
    return document.querySelector('#sidebar .nav-btn[data-tab="info"]');
  }

  // Aus der Seitenleiste mit Pfeil-Rechts direkt in den Inhaltsbereich springen
  if (direction === 'ArrowRight' && current.closest('#sidebar')) {
    const contentItems = allVisible.filter((el) => el.closest('#content'));
    if (contentItems.length > 0) {
      let bestContent = contentItems[0];
      let bestDist = Infinity;
      contentItems.forEach((el) => {
        const r = el.getBoundingClientRect();
        const dist = Math.abs((r.top + r.height / 2) - cCenterY) + r.left * 0.2;
        if (dist < bestDist) {
          bestDist = dist;
          bestContent = el;
        }
      });
      return bestContent;
    }
  }

  let verticalGroupFallback = null;
  let candidateItems = items;
  const isVerticalDirection = direction === 'ArrowUp' || direction === 'ArrowDown';
  const activeView = current.closest('#content .view.active');
  if (isVerticalDirection && current.closest('#sidebar')) {
    candidateItems = items.filter((el) => el.closest('#sidebar'));
  } else if (isVerticalDirection && activeView) {
    candidateItems = items.filter((el) => activeView.contains(el));
  }

  const currentSettingsGroup = current.closest('#view-settings.active .settings-group');
  if (currentSettingsGroup && isVerticalDirection) {
    const groups = Array.from(document.querySelectorAll('#view-settings.active .settings-group'));
    const groupIndex = groups.indexOf(currentSettingsGroup);
    const nextGroupIndex = groupIndex + (direction === 'ArrowDown' ? 1 : -1);
    const nextGroup = groups[nextGroupIndex];

    if (nextGroup) {
      const nextGroupItems = allVisible.filter((el) => nextGroup.contains(el));
      verticalGroupFallback = direction === 'ArrowDown'
        ? nextGroupItems[0]
        : nextGroupItems[nextGroupItems.length - 1];
    }

    candidateItems = items.filter((el) => currentSettingsGroup.contains(el));
  }

  let bestCandidate = null;
  let bestScore = Infinity;

  candidateItems.forEach((el) => {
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
    } else if (direction === 'ArrowRight' && dx > 20 && Math.abs(dy) < cRect.height * 0.7) {
      isValid = true;
      score = dx + Math.abs(dy) * 3;
    } else if (direction === 'ArrowLeft' && dx < -20 && Math.abs(dy) < cRect.height * 0.7) {
      isValid = true;
      score = Math.abs(dx) + Math.abs(dy) * 3;
    }

    if (isValid && score < bestScore) {
      bestScore = score;
      bestCandidate = el;
    }
  });

  if (!bestCandidate && verticalGroupFallback) {
    return verticalGroupFallback;
  }

  if (!bestCandidate && direction === 'ArrowLeft' && !current.closest('#sidebar')) {
    bestCandidate = document.querySelector('#sidebar .nav-btn.active') || document.querySelector('#sidebar .nav-btn');
  }

  return bestCandidate;
}

function findNextPlayerSettingElement(current, direction) {
  const items = Array.from(playerSettingsOverlay.querySelectorAll('.focusable'))
    .filter((el) => el.offsetParent !== null && el !== current);
  const currentRect = current.getBoundingClientRect();
  const currentX = currentRect.left + currentRect.width / 2;
  const currentY = currentRect.top + currentRect.height / 2;
  let bestCandidate = null;
  let bestScore = Infinity;

  items.forEach((el) => {
    const rect = el.getBoundingClientRect();
    const dx = rect.left + rect.width / 2 - currentX;
    const dy = rect.top + rect.height / 2 - currentY;
    let score = Infinity;

    if (direction === 'ArrowDown' && dy > 20) score = dy + Math.abs(dx) * 2.5;
    if (direction === 'ArrowUp' && dy < -20) score = Math.abs(dy) + Math.abs(dx) * 2.5;
    if (direction === 'ArrowRight' && dx > 20) score = dx + Math.abs(dy) * 3;
    if (direction === 'ArrowLeft' && dx < -20) score = Math.abs(dx) + Math.abs(dy) * 3;

    if (score < bestScore) {
      bestScore = score;
      bestCandidate = el;
    }
  });

  return bestCandidate;
}

document.addEventListener('keyup', (e) => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    seekHoldStartTime = null;
  }
});

document.addEventListener('keydown', (e) => {
  const resetSettingsDialog = document.getElementById('reset-settings-dialog');
  if (resetSettingsDialog && !resetSettingsDialog.classList.contains('hidden')) {
    if (e.keyCode === 461 || e.key === 'Escape' || e.key === 'Backspace') {
      e.preventDefault();
      closeResetSettingsDialog();
    } else if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      const buttons = Array.from(resetSettingsDialog.querySelectorAll('.focusable'));
      const currentIndex = buttons.indexOf(document.activeElement);
      const direction = e.key === 'ArrowRight' ? 1 : -1;
      buttons[(currentIndex + direction + buttons.length) % buttons.length].focus();
    } else if (e.key === 'Enter' || e.keyCode === 13) {
      e.preventDefault();
      document.activeElement.click();
    } else {
      e.preventDefault();
    }
    return;
  }

  // LG webOS Zurück-Taste (461) oder Escape/Backspace
  if (e.keyCode === 461 || e.key === 'Escape' || (e.key === 'Backspace' && document.activeElement.tagName !== 'INPUT')) {
    if (!playerOverlay.classList.contains('hidden')) {
      e.preventDefault();
      if (!playerSettingsOverlay.classList.contains('hidden')) {
        closePlayerSettings();
      } else if (isHudVisible()) {
        hideHud();
      } else {
        stopStream();
        updateFocusables();
      }
    } else {
      const activeView = document.querySelector('#content .view.active');
      if (activeView && activeView.contains(document.activeElement)) {
        e.preventDefault();
        const activeTab = activeView.querySelector('[role="tablist"] [aria-selected="true"]');
        const tab = activeView.id.slice('view-'.length);
        const navButton = document.querySelector(`#sidebar .nav-btn[data-tab="${tab}"]`);
        if (activeTab && document.activeElement !== activeTab) {
          activeTab.focus();
          activeTab.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        } else if (navButton) {
          navButton.focus();
        }
      }
    }
    return;
  }

  // Steuerung im Vollbild-Player
  if (!playerOverlay.classList.contains('hidden')) {
    const isDirectionKey = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key);

    // Wenn HUD ausgeblendet ist: Richtungstaste blendet nur HUD ein
    if (isDirectionKey && !isHudVisible()) {
      e.preventDefault();
      showHud();
      return;
    }

    showHud();

    if (!playerSettingsOverlay.classList.contains('hidden')) {
      if (isDirectionKey) {
        e.preventDefault();
        playerSettingsUserNavigated = true;
        const nextSetting = findNextPlayerSettingElement(document.activeElement, e.key);
        if (nextSetting) nextSetting.focus();
      } else if (e.key === 'Enter' || e.keyCode === 13) {
        e.preventDefault();
        if (document.activeElement && playerSettingsOverlay.contains(document.activeElement)) {
          document.activeElement.click();
        }
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      playerSettingsBtn.focus();
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (document.activeElement === playerSettingsBtn) {
        subtitleBtn.focus();
      } else if (document.activeElement === subtitleBtn) {
        subtitleBtn.blur();
      }
      return;
    }

    if (e.key === 'Enter' || e.keyCode === 13) {
      e.preventDefault();
      if (document.activeElement === playerSettingsBtn) {
        playerSettingsBtn.click();
      } else if (document.activeElement === subtitleBtn) {
        subtitleBtn.click();
      } else if (document.activeElement === playerBackBtn) {
        playerBackBtn.click();
      } else {
        video.paused ? video.play() : video.pause();
      }
      return;
    }

    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      if (!e.repeat || seekHoldStartTime === null) {
        seekHoldStartTime = Date.now();
      }
      const heldMs = Date.now() - seekHoldStartTime;
      const step = heldMs >= 2000 ? 60 : 15;
      const delta = e.key === 'ArrowRight' ? step : -step;

      let targetTime = video.currentTime + delta;
      if (video.seekable && video.seekable.length > 0) {
        const minTime = isCurrentStreamLive && fixedRewindWindow > 0
          ? Math.max(video.seekable.start(0), video.seekable.end(video.seekable.length - 1) - fixedRewindWindow)
          : video.seekable.start(0);
        const maxTime = video.seekable.end(video.seekable.length - 1);
        targetTime = Math.min(maxTime, Math.max(minTime, targetTime));
      }
      video.currentTime = targetTime;
      updateTimelineUI();
    }
    return;
  }

  // Enter-Taste löst Klick auf fokussierte Karten/Buttons aus
  if ((e.key === 'Enter' || e.keyCode === 13) && document.activeElement && document.activeElement.tagName !== 'INPUT') {
    e.preventDefault();
    document.activeElement.click();
    return;
  }

  const activeInfoPanel = document.querySelector('#view-info.active .info-panel.active');
  const activeElement = document.activeElement;
  const isExpandedLicense = activeInfoPanel
    && activeInfoPanel.id === 'info-panel-software'
    && activeElement.classList.contains('software-license-toggle')
    && activeElement.getAttribute('aria-expanded') === 'true';
  if (
    activeInfoPanel
    && !activeElement.closest('#sidebar')
    && ['ArrowUp', 'ArrowDown'].includes(e.key)
    && (activeInfoPanel.id === 'info-panel-about' || isExpandedLicense)
  ) {
    e.preventDefault();
    scrollInfoContent(e.key);
    return;
  }

  // 2D-Navigation
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
    if (document.activeElement && document.activeElement.tagName === 'INPUT' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      return;
    }
    e.preventDefault();
    const nextEl = findNext2DElement(document.activeElement, e.key);
    if (nextEl) {
      const shouldCenterCard = shouldCenterChannelCard(document.activeElement, nextEl, e.key);
      nextEl.focus();
      if (shouldCenterCard) {
        centerChannelCard(nextEl);
      } else {
        nextEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    } else if (
      ['ArrowUp', 'ArrowDown'].includes(e.key)
      && document.getElementById('content').contains(document.activeElement)
    ) {
      scrollContentToBoundary(e.key);
    }
  }
});
