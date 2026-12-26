// admin/app.js — administrator request inspector logic.
import { loadCatalog, catalog } from '../core/data.js';
import { decodeConfiguration, extractEncoded, buildConfiguratorShareUrl } from '../core/codec.js';
import { validateConfiguration, resolveDomainInfo } from '../core/validation.js';
import { computePriceBreakdown } from '../core/pricing.js';
import { formatPrice, formatPeriod, buildSummaryText, buildAdminJson, buildPaymentUrl } from '../core/format.js';
import { copyText } from '../core/clipboard.js';
import { icon, el, clear, initChrome, setBranding } from '../core/ui.js';

let catalogData = null;
let settings = null;

const fmt = (n) => formatPrice(n, settings);

async function init() {
  initChrome();
  renderLoading();
  try {
    catalogData = await loadCatalog();
  } catch (e) {
    renderLoadError([e.message]);
    return;
  }
  if (catalogData.errors.length) {
    renderLoadError(catalogData.errors);
    return;
  }
  settings = catalogData.settings;
  setBranding(settings.hostingName);
  document.getElementById('adminSubtitle').textContent =
    `Open a shared configuration link to review and validate a customer request for ${settings.hostingName || 'LANVEX Hosting'}. Prices are always recalculated from the current configuration files.`;
  document.title = `${settings.hostingName || 'LANVEX Hosting'} — Administrator`;
  renderAdmin();
  window.addEventListener('hashchange', () => renderAdmin());
}

function renderLoading() {
  const box = document.getElementById('adminContent');
  clear(box);
  box.appendChild(el('div', { class: 'admin-card glass-card' }, [
    el('div', { class: 'loading-box' }, [el('div', { class: 'spinner' }), el('p', { text: 'Loading configuration data…' })])
  ]));
}

function renderLoadError(errors) {
  const box = document.getElementById('adminContent');
  clear(box);
  box.appendChild(el('div', { class: 'notice notice-error' }, [
    icon('alert-circle'),
    el('div', {}, [
      el('div', { class: 'notice-title', text: 'Could not load configuration data' }),
      el('div', { class: 'notice-text' }, [
        el('ul', { style: 'padding-left:1.25rem;display:flex;flex-direction:column;gap:0.4rem;margin-top:0.5rem;' }, errors.map((e) => el('li', { text: e }))),
        el('button', { class: 'btn btn-primary btn-sm', style: 'margin-top:1rem;', onclick: () => location.reload() }, [icon('refresh'), 'Retry'])
      ])
    ])
  ]));
}

function renderAdmin() {
  const box = document.getElementById('adminContent');
  clear(box);

  const encoded = extractEncoded(window.location.hash);
  if (!encoded) {
    renderEmpty(box);
    return;
  }

  const dec = decodeConfiguration(encoded);
  if (!dec.ok) {
    renderDecodeError(box, dec.error);
    return;
  }

  const res = validateConfiguration(dec.payload, catalogData);
  renderResult(box, res);
}

function renderEmpty(box) {
  const input = el('input', {
    class: 'input',
    type: 'text',
    placeholder: 'Paste a configuration link (e.g. …/#c=…)',
    'aria-label': 'Configuration link',
    spellcheck: 'false'
  });
  const loadBtn = el('button', { class: 'btn btn-primary', onclick: () => loadPasted(input) }, [icon('arrow-right'), 'Load']);
  const err = el('div', { class: 'field-error', id: 'pasteError', text: '' });

  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') loadPasted(input); });

  box.appendChild(el('div', { class: 'admin-card glass-card' }, [
    el('div', { class: 'empty-state' }, [
      el('div', { class: 'empty-icon' }, [icon('link')]),
      el('h2', { text: 'No configuration loaded' }),
      el('p', { text: 'Paste a shared configuration link below, or open this page with an admin.html#c=… link.' })
    ]),
    el('div', { class: 'paste-box' }, [
      el('div', { class: 'paste-row' }, [input, loadBtn]),
      err
    ])
  ]));
}

function loadPasted(input) {
  const raw = input.value.trim();
  let enc = extractEncoded(raw);
  if (!enc && /^[A-Za-z0-9_-]+$/.test(raw)) enc = raw;
  if (!enc) {
    const err = document.getElementById('pasteError');
    if (err) err.textContent = 'That does not look like a configuration link.';
    return;
  }
  history.replaceState(null, '', `#c=${enc}`);
  renderAdmin();
}

function renderDecodeError(box, message) {
  box.appendChild(el('div', { class: 'status-banner invalid' }, [
    el('div', { class: 'status-icon' }, [icon('x-circle')]),
    el('div', {}, [
      el('div', { class: 'status-title', text: 'Could not read the configuration' }),
      el('div', { class: 'status-text', text: message })
    ])
  ]));
  box.appendChild(pasteBox());
}

function pasteBox() {
  const input = el('input', {
    class: 'input', type: 'text', placeholder: 'Paste a configuration link…',
    'aria-label': 'Configuration link', spellcheck: 'false'
  });
  const loadBtn = el('button', { class: 'btn btn-glass', onclick: () => loadPasted(input) }, [icon('arrow-right'), 'Load']);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') loadPasted(input); });
  return el('div', { class: 'admin-card glass-card' }, [
    el('div', { class: 'paste-box' }, [
      el('div', { class: 'paste-row' }, [input, loadBtn]),
      el('div', { class: 'field-error', id: 'pasteError', text: '' })
    ])
  ]);
}

function renderResult(box, res) {
  const { status, errors, normalized } = res;

  // Status banner
  const banner = el('div', { class: 'status-banner ' + status });
  if (status === 'valid') {
    banner.appendChild(el('div', { class: 'status-icon' }, [icon('check-circle')]));
    banner.appendChild(el('div', {}, [
      el('div', { class: 'status-title', text: 'Valid configuration' }),
      el('div', { class: 'status-text', text: 'This request matches the current catalog and can be processed.' })
    ]));
  } else if (status === 'outdated') {
    banner.appendChild(el('div', { class: 'status-icon' }, [icon('alert-triangle')]));
    banner.appendChild(el('div', {}, [
      el('div', { class: 'status-title', text: 'Outdated configuration' }),
      el('div', { class: 'status-text', text: 'Some selections are no longer available in the current catalog.' })
    ]));
  } else {
    banner.appendChild(el('div', { class: 'status-icon' }, [icon('x-circle')]));
    banner.appendChild(el('div', {}, [
      el('div', { class: 'status-title', text: 'Invalid configuration' }),
      el('div', { class: 'status-text', text: 'The configuration contains errors and cannot be processed.' })
    ]));
  }
  box.appendChild(banner);

  if (errors.length) {
    const list = el('div', { class: 'error-list' });
    for (const err of errors) {
      list.appendChild(el('div', { class: 'error-item ' + err.level }, [
        icon(err.level === 'invalid' ? 'x-circle' : 'alert-triangle'),
        el('div', {}, [
          el('span', { class: 'field', text: err.field }),
          el('div', { text: err.message })
        ])
      ]));
    }
    box.appendChild(el('div', { class: 'admin-card glass-card' }, [
      el('div', { class: 'summary-title', style: 'margin-bottom:0.25rem;' }, [icon('alert-circle'), 'Validation issues']),
      list
    ]));
  }

  if (normalized) {
    box.appendChild(buildDetails(normalized));
    if (status === 'valid') {
      box.appendChild(buildBreakdown(normalized));
    } else {
      box.appendChild(el('div', { class: 'notice notice-warning' }, [
        icon('alert-triangle'),
        el('div', {}, [
          el('div', { class: 'notice-title', text: 'Price unavailable' }),
          el('div', { class: 'notice-text', text: 'Prices are only shown once the configuration is valid. Fix the issues above or ask the customer to send a new link.' })
        ])
      ]));
    }
    box.appendChild(buildActions(normalized, status));
  }

  box.appendChild(pasteBox());
}

function buildDetails(normalized) {
  const plansById = catalog.plansById(catalogData);
  const coresById = catalog.coresById(catalogData);
  const versionsById = catalog.versionsById(catalogData);
  const addonsById = catalog.addonsById(catalogData);
  const presetsById = catalog.domainPresetsById(catalogData);

  const plan = plansById[normalized.plan];
  const core = coresById[normalized.core];
  const version = versionsById[normalized.minecraft_version];
  const domainInfo = resolveDomainInfo(normalized, catalogData);

  const cell = (label, value, sub, mono) => el('div', { class: 'data-cell' + (mono ? ' mono' : '') }, [
    el('div', { class: 'label', text: label }),
    el('div', { class: 'value', text: value }),
    sub ? el('div', { class: 'sub', text: sub }) : null
  ]);

  const grid = el('div', { class: 'data-grid' }, [
    cell('Nickname', normalized.nickname),
    cell('Subdomain', normalized.subdomain || '—'),
    cell('Plan', plan ? plan.name : normalized.plan, plan ? `Base: ${fmt(plan.price)}` : 'Not in catalog'),
    cell('Core', core ? core.name : normalized.core),
    cell('Minecraft version', version ? (version.label || version.id) : normalized.minecraft_version),
    cell('RAM', `${normalized.resources.ram} ${settings.resources.ram.unit}`)
  ]);

  let domainValue;
  let domainSub = '';
  if (normalized.domain.kind === 'preset') {
    const preset = presetsById[normalized.domain.id];
    domainValue = domainInfo.hostname || normalized.domain.id;
    domainSub = preset ? `${preset.name} (${preset.tier})` : 'Not in catalog';
  } else {
    domainValue = domainInfo.hostname || normalized.domain.domain;
    domainSub = 'Custom domain' + (domainInfo.target ? ` — CNAME to ${domainInfo.target}` : '');
  }
  grid.appendChild(cell('Domain', domainValue, domainSub, true));

  const addonNames = normalized.addons.map((id) => { const a = addonsById[id]; return a ? a.name : id; });
  grid.appendChild(cell('Add-ons', addonNames.length ? addonNames.join(', ') : 'none'));
  grid.appendChild(cell('Terms accepted', normalized.tos_accepted ? 'Yes' : 'No'));

  return el('div', { class: 'admin-card glass-card' }, [
    el('div', { class: 'summary-title' }, [icon('server'), 'Request details']),
    grid
  ]);
}

function buildBreakdown(normalized) {
  const breakdown = computePriceBreakdown(normalized, catalogData);
  const rows = el('div', { class: 'breakdown' });
  for (const line of breakdown.lines) {
    rows.appendChild(el('div', { class: 'breakdown-row' }, [
      el('span', { class: 'k', text: line.label }),
      el('span', { class: 'v', text: fmt(line.amount) })
    ]));
  }
  if (!breakdown.lines.length) {
    rows.appendChild(el('div', { class: 'breakdown-row' }, [el('span', { class: 'k', text: 'No chargeable items' }), el('span', { class: 'v', text: fmt(0) })]));
  }
  rows.appendChild(el('div', { class: 'breakdown-total' }, [
    el('span', { class: 'k', text: 'Total estimated price' }),
    el('span', { class: 'amount' }, [el('span', { text: fmt(breakdown.total) }), el('span', { class: 'period', text: ' ' + formatPeriod(settings) })])
  ]));

  return el('div', { class: 'admin-card glass-card' }, [
    el('div', { class: 'summary-title' }, [icon('cpu'), 'Price breakdown']),
    rows
  ]);
}

function buildActions(normalized, status) {
  const actions = el('div', { class: 'admin-actions' });

  const copyJsonBtn = el('button', { class: 'btn btn-primary', onclick: () => doCopy(copyJsonBtn, buildAdminJson(normalized), 'Copy JSON') }, [icon('copy'), 'Copy configuration as JSON']);
  actions.appendChild(copyJsonBtn);

  if (status === 'valid') {
    const breakdown = computePriceBreakdown(normalized, catalogData);
    const summaryText = buildSummaryText(normalized, catalogData, breakdown);
    const copySummaryBtn = el('button', { class: 'btn btn-glass', onclick: () => doCopy(copySummaryBtn, summaryText, 'Copy summary') }, [icon('copy'), 'Copy readable summary']);
    actions.appendChild(copySummaryBtn);

    const plan = catalog.plansById(catalogData)[normalized.plan];
    const domainInfo = resolveDomainInfo(normalized, catalogData);
    const paymentNote = `${normalized.nickname} — ${plan ? plan.name : normalized.plan}${domainInfo.hostname ? ' — ' + domainInfo.hostname : ''}`;
    const paymentUrl = buildPaymentUrl(settings, breakdown.total, paymentNote);
    if (paymentUrl) {
      const copyPaymentBtn = el('button', { class: 'btn btn-glass', onclick: () => doCopy(copyPaymentBtn, paymentUrl, 'Copy payment link') }, [icon('copy'), 'Copy payment link']);
      actions.appendChild(copyPaymentBtn);
    }

    const openLink = buildConfiguratorShareUrl(normalized);
    actions.appendChild(el('a', { class: 'btn btn-glass', href: openLink, target: '_blank', rel: 'noopener noreferrer' }, [icon('external'), 'Open in configurator']));
  }

  return el('div', { class: 'admin-card glass-card' }, [
    el('div', { class: 'summary-title' }, [icon('send'), 'Actions']),
    actions,
    el('div', { class: 'notice notice-info', style: 'margin-top:1rem;' }, [
      icon('alert-circle'),
      el('div', {}, [
        el('div', { class: 'notice-title', text: 'Manual processing only' }),
        el('div', { class: 'notice-text', text: 'Prices are recalculated from the current configuration files and reflect today\u2019s catalog, not the moment the link was created. Review the request manually before provisioning.' })
      ])
    ])
  ]);
}

async function doCopy(btn, text, original) {
  try {
    await copyText(text);
    const originalHTML = btn.innerHTML;
    btn.textContent = 'Copied!';
    setTimeout(() => { btn.innerHTML = originalHTML; }, 2000);
  } catch (e) {
    const originalHTML = btn.innerHTML;
    btn.textContent = 'Copy failed';
    setTimeout(() => { btn.innerHTML = originalHTML; }, 2000);
  }
}

init();
