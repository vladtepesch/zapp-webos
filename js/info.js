async function setupReadmeContent() {
  const container = document.getElementById('readme-content');
  if (!container) return;

  try {
    const response = await fetch('README.md', { cache: 'no-store' });
    if (!response.ok) throw new Error(`README konnte nicht geladen werden (${response.status})`);
    const markdown = await response.text();
    container.innerHTML = marked.parse(markdown, { gfm: true, breaks: false });

    container.querySelectorAll('a[href]').forEach((link) => {
      link.setAttribute('target', '_blank');
      link.setAttribute('rel', 'noopener');
    });
    container.querySelectorAll('img').forEach((image) => {
      if (/banner/i.test(image.getAttribute('src') || '')) {
        const banner = document.createElement('div');
        banner.className = 'about-banner';
        image.replaceWith(banner);
        banner.appendChild(image);
      } else {
        const screenshot = document.createElement('div');
        screenshot.className = 'about-screenshot';
        image.replaceWith(screenshot);
        screenshot.appendChild(image);
      }
    });
  } catch (error) {
    container.innerHTML = '<p class="info-error">Die README.md konnte nicht geladen werden.</p>';
  }
}

function renderSoftwareLicenses() {
  const container = document.getElementById('software-license-list');
  container.textContent = '';

  USED_SOFTWARE.forEach((software, index) => {
    const entry = document.createElement('article');
    entry.className = 'software-license-entry';

    const heading = document.createElement('div');
    heading.className = 'software-license-heading';

    const name = document.createElement('span');
    name.className = 'software-license-name';
    name.textContent = software.name;
    heading.appendChild(name);

    if (software.version && software.version !== 'N/A') {
      const version = document.createElement('span');
      version.className = 'software-license-version';
      version.textContent = software.version;
      heading.appendChild(version);
    }

    const usage = document.createElement('p');
    usage.className = 'software-license-usage';
    usage.textContent = software.usage || '';

    const actions = document.createElement('div');
    actions.className = 'software-license-actions';

    if (software.project_url) {
      const projectLink = document.createElement('a');
      projectLink.className = 'software-project-button focusable';
      projectLink.href = software.project_url;
      projectLink.target = '_blank';
      projectLink.rel = 'noopener';
      projectLink.setAttribute('aria-label', `Projektseite von ${software.name} öffnen`);
      projectLink.textContent = `🌐 ${software.project_url}`;
      actions.appendChild(projectLink);
    }

    const details = document.createElement('div');
    details.id = `software-license-details-${index}`;
    details.className = 'software-license-details';
    details.hidden = true;

    const toggle = document.createElement('button');
    toggle.className = 'software-license-toggle focusable';
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-controls', details.id);

    const toggleIcon = document.createElement('span');
    toggleIcon.className = 'software-license-toggle-icon';
    toggleIcon.textContent = '▸';
    toggle.appendChild(toggleIcon);

    const licenseName = document.createElement('span');
    licenseName.textContent = software.license || 'Lizenztext';
    toggle.appendChild(licenseName);

    toggle.addEventListener('click', () => {
      const expanded = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', String(!expanded));
      toggleIcon.textContent = expanded ? '▸' : '▾';
      details.hidden = expanded;

      if (!expanded && !details.dataset.loaded) {
        details.textContent = '';
        loadSoftwareLicense(software, details);
      }
    });

    actions.appendChild(toggle);
    entry.appendChild(heading);
    entry.appendChild(usage);
    entry.appendChild(actions);
    entry.appendChild(details);
    container.appendChild(entry);
  });
}

async function loadSoftwareLicense(software, details) {
  if (!software.license_file) {
    details.textContent = 'Für diesen Eintrag ist keine separate Lizenzdatei hinterlegt.';
    details.dataset.loaded = 'true';
    return;
  }

  try {
    const response = await fetch(software.license_file);
    if (!response.ok) {
      throw new Error(`Laden der Lizenzdatei fehlgeschlagen (${response.status}): ${software.license_file}`);
    }

    const licenseText = await response.text();
    const pre = document.createElement('pre');
    pre.className = 'software-license-text';
    pre.textContent = licenseText;
    details.appendChild(pre);
    details.dataset.loaded = 'true';
  } catch (error) {
    console.error(error);
    details.textContent = `Die Lizenzdatei „${software.license_file}“ konnte nicht geladen werden.`;
  }
}

function setupInfoTabs() {
  const tabs = Array.from(document.querySelectorAll('.info-tab'));

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      tabs.forEach((item) => {
        const active = item === tab;
        item.classList.toggle('active', active);
        item.setAttribute('aria-selected', String(active));
      });

      document.querySelectorAll('.info-panel').forEach((panel) => {
        panel.classList.toggle('active', panel.id === `info-panel-${tab.dataset.infoTab}`);
      });
      document.getElementById('content').scrollTop = 0;
    });
  });
}
