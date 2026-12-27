(() => {
  const select = document.getElementById('regionSelect');
  if (!select || select.dataset.cardMapPicker === '1') return;
  select.dataset.cardMapPicker = '1';
  select.classList.add('region-native-select');

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'region-picker-btn';
  button.setAttribute('aria-haspopup', 'dialog');
  select.insertAdjacentElement('afterend', button);

  const dialog = document.createElement('dialog');
  dialog.className = 'region-picker-dialog';
  dialog.setAttribute('aria-label', 'Choose a UK region');
  dialog.innerHTML = `
    <div class="region-picker-panel">
      <div class="region-picker-head">
        <strong>Choose region</strong>
        <button type="button" class="region-picker-close" aria-label="Close region picker">✕</button>
      </div>
      <div class="region-picker-options" role="radiogroup" aria-label="UK regions"></div>
    </div>`;
  document.body.appendChild(dialog);

  const optionsBox = dialog.querySelector('.region-picker-options');
  const closeBtn = dialog.querySelector('.region-picker-close');
  const REGION_ORDER = [
    'North East',
    'North West',
    'Yorkshire and The Humber',
    'East Midlands',
    'West Midlands',
    'East of England',
    'London',
    'South East',
    'South West',
    'Wales',
    'Scotland',
    'Northern Ireland'
  ];
  const CACHE_KEY = 'tcm_event_region_cache_v1';
  // A conservative fallback for known, unambiguous UK localities. This
  // classifies the event for filtering only; it does not invent a venue.
  const LOCALITY_REGIONS = new Map(Object.entries({
    'belfast': 'Northern Ireland', 'derry': 'Northern Ireland',
    'londonderry': 'Northern Ireland', 'lisburn': 'Northern Ireland',
    'newry': 'Northern Ireland',
    'edinburgh': 'Scotland', 'glasgow': 'Scotland', 'aberdeen': 'Scotland',
    'dundee': 'Scotland', 'inverness': 'Scotland',
    'cardiff': 'Wales', 'swansea': 'Wales', 'wrexham': 'Wales',
    'london': 'London', 'twickenham': 'London',
    'hull': 'Yorkshire and The Humber', 'kingston upon hull': 'Yorkshire and The Humber',
    'leeds': 'Yorkshire and The Humber', 'sheffield': 'Yorkshire and The Humber',
    'doncaster': 'Yorkshire and The Humber', 'york': 'Yorkshire and The Humber',
    'liverpool': 'North West', 'manchester': 'North West', 'carlisle': 'North West',
    'sunderland': 'North East', 'newcastle upon tyne': 'North East',
    'derby': 'East Midlands', 'leicester': 'East Midlands', 'nottingham': 'East Midlands',
    'lincoln': 'East Midlands', 'newark-on-trent': 'East Midlands',
    'birmingham': 'West Midlands', 'coventry': 'West Midlands',
    'solihull': 'West Midlands', 'stoke-on-trent': 'West Midlands',
    'ipswich': 'East of England', 'cambridge': 'East of England', 'norwich': 'East of England',
    'stowmarket': 'East of England', 'colchester': 'East of England', 'luton': 'East of England',
    'brighton': 'South East', 'southampton': 'South East', 'milton keynes': 'South East',
    'bognor regis': 'South East', 'maidstone': 'South East', 'guildford': 'South East',
    'bristol': 'South West', 'bath': 'South West', 'swindon': 'South West',
    'cheltenham': 'South West', 'exeter': 'South West'
  }));

  function localityRegion(event) {
    const parts = String(event?.city || event?.location || '')
      .trim().toLowerCase().split(',').map(part => part.trim().replace(/\s+/g, ' ')).filter(Boolean);
    // Explicit country names are safe even when the town name is ambiguous.
    if (['uk', 'united kingdom'].includes(parts[parts.length - 1])) parts.pop();
    const country = parts[parts.length - 1];
    for (const region of ['Northern Ireland', 'Scotland', 'Wales']) {
      if (country === region.toLowerCase()) return region;
    }
    if (country === 'england') parts.pop();
    const region = parts.length === 1 ? LOCALITY_REGIONS.get(parts[0]) || '' : '';
    if (country === 'england' && ['Northern Ireland', 'Scotland', 'Wales'].includes(region)) return '';
    return region;
  }

  function selectedText() {
    return select.options[select.selectedIndex]?.textContent?.trim() || 'All UK';
  }

  function syncButton() {
    button.textContent = selectedText();
    button.setAttribute('aria-label', `Region: ${selectedText()}. Change region`);
  }

  function buildOptions() {
    optionsBox.replaceChildren();
    [...select.options].forEach(opt => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'region-picker-option';
      item.setAttribute('role', 'radio');
      item.setAttribute('aria-checked', String(opt.value === select.value));
      item.textContent = opt.textContent;
      item.addEventListener('click', () => {
        select.value = opt.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
        syncButton();
        dialog.close();
        button.focus();
      });
      optionsBox.appendChild(item);
    });
  }

  function normalizePostcode(value) {
    const raw = String(value || '').toUpperCase().replace(/\s+/g, ' ').trim();
    const match = raw.match(/\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/i);
    if (!match) return '';
    const compact = match[1].replace(/\s+/g, '');
    return compact.length > 3 ? `${compact.slice(0, -3)} ${compact.slice(-3)}` : compact;
  }

  function eventPostcode(event) {
    return normalizePostcode([event?.postcode, event?.address, event?.venue].filter(Boolean).join(' '));
  }

  function regionFromLookup(result) {
    if (!result) return '';
    if (result.country === 'Scotland' || result.country === 'Wales' || result.country === 'Northern Ireland') {
      return result.country;
    }
    return result.region || '';
  }

  function readCache() {
    try {
      const parsed = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
      const cache = Object.create(null);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [postcode, region] of Object.entries(parsed)) {
          if (normalizePostcode(postcode) === postcode && REGION_ORDER.includes(region)) {
            cache[postcode] = region;
          }
        }
      }
      return cache;
    } catch (_) { return Object.create(null); }
  }

  function writeCache(cache) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); }
    catch (_) {}
  }

  function populateRegionSelect(events) {
    const previous = select.value;
    const available = new Set(events.map(e => e.region).filter(Boolean));
    const ordered = REGION_ORDER.filter(r => available.has(r));
    const extras = [...available].filter(r => !REGION_ORDER.includes(r)).sort((a, b) => a.localeCompare(b));
    const regions = [...ordered, ...extras];

    select.replaceChildren();
    const all = document.createElement('option');
    all.value = '';
    all.textContent = 'All UK';
    select.appendChild(all);

    for (const region of regions) {
      const opt = document.createElement('option');
      opt.value = region;
      opt.textContent = region;
      select.appendChild(opt);
    }

    if ([...select.options].some(opt => opt.value === previous)) select.value = previous;
    syncButton();
  }

  async function hydrateRegions() {
    let events = null;
    for (let i = 0; i < 80; i += 1) {
      try {
        if (typeof currentEvents !== 'undefined' && Array.isArray(currentEvents) && currentEvents.length) {
          events = currentEvents;
          break;
        }
      } catch (_) {}
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    if (!events) return;

    const cache = readCache();
    const needed = new Set();
    const refresh = () => {
      populateRegionSelect(events);
      try { if (typeof render === 'function') render(); }
      catch (error) { console.warn('Could not refresh region filters:', error); }
    };

    // Explicit event regions and cached postcode regions take priority.
    // For city-only records (venue still TBC), use a known locality now.
    for (const event of events) {
      if (event.region) continue;
      const postcode = eventPostcode(event);
      if (!postcode) {
        event.region = localityRegion(event);
      } else if (cache[postcode]) {
        event.region = cache[postcode];
      } else {
        needed.add(postcode);
      }
    }
    refresh();

    if (!needed.size) return;
    // The postcode API accepts at most 100 codes per bulk request. Look
    // up every batch, continuing even if one batch is unavailable.
    const postcodes = [...needed];
    for (let i = 0; i < postcodes.length; i += 100) {
      try {
        const response = await fetch('https://api.postcodes.io/postcodes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ postcodes: postcodes.slice(i, i + 100) })
        });
        if (!response.ok) throw new Error(`Postcode service HTTP ${response.status}`);
        const payload = await response.json();
        for (const row of payload.result || []) {
          const postcode = normalizePostcode(row.query);
          const region = regionFromLookup(row.result);
          if (postcode && REGION_ORDER.includes(region)) cache[postcode] = region;
        }
      } catch (error) {
        console.warn('Region lookup unavailable:', error);
      }
    }
    writeCache(cache);

    for (const event of events) {
      if (event.region) continue;
      const postcode = eventPostcode(event);
      event.region = cache[postcode] || localityRegion(event);
    }
    refresh();
  }

  button.addEventListener('click', () => {
    buildOptions();
    dialog.showModal();
  });
  closeBtn.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
  dialog.addEventListener('close', syncButton);
  select.addEventListener('change', syncButton);

  new MutationObserver(() => syncButton()).observe(select, { childList: true, subtree: true });
  syncButton();
  hydrateRegions();
})();
