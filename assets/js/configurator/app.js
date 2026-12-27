// configurator/app.js — customer configurator logic.
import { loadCatalog, catalog } from '../core/data.js';
import {
  SHARE_SCHEMA_VERSION, decodeConfiguration, extractEncoded,
  buildConfiguratorShareUrl, buildAdminUrl
} from '../core/codec.js';
import {
  validateNickname, validateSubdomain, validateCustomDomainInput,
  effectiveResourceRange, resourceWithinRange, validateConfiguration,
  resolveDomainInfo
} from '../core/validation.js';
import { computePriceBreakdown } from '../core/pricing.js';
import { formatPrice, formatPeriod, buildSummaryText, buildPaymentUrl } from '../core/format.js';
import { copyText } from '../core/clipboard.js';
import { icon, el, clear, initChrome, setBranding } from '../core/ui.js';

const STEPS = [
  { id: 'plan', label: 'Plan', icon: 'server' },
  { id: 'core', label: 'Core', icon: 'cpu' },
  { id: 'version', label: 'Version', icon: 'package' },
  { id: 'resources', label: 'Resources', icon: 'memory' },
  { id: 'domain', label: 'Domain', icon: 'globe' },
  { id: 'addons', label: 'Add-ons', icon: 'package' },
  { id: 'review', label: 'Review', icon: 'check' },
  { id: 'terms', label: 'Terms', icon: 'shield' }
];

let catalogData = null;
let settings = null;
let currentStep = 0;
let viewMode = 'wizard'; // 'wizard' | 'completion'
let generatedPayload = null;
let banner = null;

const state = {
  nickname: '',
  subdomain: '',
  plan: null,
  core: null,
  version: null,
  ram: 0,
  domain: { kind: null, id: null, domain: '' },
  addons: [],
  tosAccepted: false
};

const DRAFT_KEY = 'lanvex-configurator-draft';

// ---- lookups ----
const plansById = () => catalog.plansById(catalogData);
const coresById = () => catalog.coresById(catalogData);
const versionsById = () => catalog.versionsById(catalogData);
const addonsById = () => catalog.addonsById(catalogData);
const presetsById = () => catalog.domainPresetsById(catalogData);

const planObj = () => (state.plan ? plansById()[state.plan] : null);
const coreObj = () => (state.core ? coresById()[state.core] : null);
const versionObj = () => (state.version ? versionsById()[state.version] : null);

const fmt = (n) => formatPrice(n, settings);
const nickCheck = () => validateNickname(state.nickname, settings);
// The effective subdomain: a valid user-entered value, independent of the nickname.
const subdomainValue = () => {
  const s = validateSubdomain(state.subdomain, settings);
  return s.valid ? s.value : '';
};

// ---- helpers ----
function clampResource(key, val) {
  const p = planObj();
  if (!p) return;
  const r = effectiveResourceRange(p, settings, key);
  let v = val;
  if (v < r.min) v = r.min;
  if (v > r.max) v = r.max;
  const steps = Math.round((v - r.min) / r.step);
  v = r.min + steps * r.step;
  state[key] = Math.round(v * 1e6) / 1e6;
}

function clearHash() {
  const base = new URL('./', window.location.href).href;
  if (window.location.hash) history.replaceState(null, '', base);
}

// ---- draft persistence (localStorage) ----
function saveDraft() {
  if (viewMode !== 'wizard') return;
  if (window.location.hash && extractEncoded(window.location.hash)) return;
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({
      nickname: state.nickname,
      subdomain: state.subdomain,
      plan: state.plan,
      core: state.core,
      version: state.version,
      ram: state.ram,
      domain: { kind: state.domain.kind, id: state.domain.id, domain: state.domain.domain },
      addons: [...state.addons],
      tosAccepted: state.tosAccepted
    }));
  } catch (e) { /* storage unavailable or full; ignore */ }
}

function clearDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* ignore */ }
}

function sanitizeDraft(raw) {
  const d = raw && typeof raw === 'object' ? raw : {};
  const pl = typeof d.plan === 'string' ? plansById()[d.plan] : null;
  const co = typeof d.core === 'string' ? coresById()[d.core] : null;
  state.nickname = typeof d.nickname === 'string' ? d.nickname : '';
  state.plan = (pl && pl.available) ? pl.id : null;
  state.core = (co && co.available) ? co.id : null;
  state.version = null;
  if (co && co.available) {
    const v = typeof d.version === 'string' ? versionsById()[d.version] : null;
    if (v && v.available && co.versions.includes(v.id)) state.version = v.id;
  }
  const plan = planObj();
  state.ram = plan ? plan.resources.ram : 0;
  if (plan && typeof d.ram === 'number' && Number.isFinite(d.ram)) { state.ram = d.ram; clampResource('ram', d.ram); }
  state.subdomain = typeof d.subdomain === 'string' ? d.subdomain : '';
  state.domain = { kind: null, id: null, domain: '' };
  if (d.domain && d.domain.kind === 'preset') {
    const preset = typeof d.domain.id === 'string' ? presetsById()[d.domain.id] : null;
    if (preset && preset.available) state.domain = { kind: 'preset', id: preset.id, domain: '' };
  } else if (d.domain && d.domain.kind === 'custom' && catalogData.domains.custom.enabled && catalogData.domains.custom.available) {
    state.domain = { kind: 'custom', id: null, domain: typeof d.domain.domain === 'string' ? d.domain.domain : '' };
  }
  state.addons = Array.isArray(d.addons)
    ? d.addons.filter((id) => { const a = addonsById()[id]; return a && a.available; })
    : [];
  state.tosAccepted = d.tosAccepted === true;
}

function loadDraft() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(DRAFT_KEY)); } catch (e) { raw = null; }
  if (!raw || typeof raw !== 'object') return false;
  sanitizeDraft(raw);
  return !!(state.nickname || state.plan || state.core || state.domain.kind);
}

// Marks a state change: drop any share hash and persist the draft.
function markChanged() {
  clearHash();
  saveDraft();
}

function domainValid() {
  if (state.domain.kind === 'preset') {
    const p = presetsById()[state.domain.id];
    return !!(p && p.available);
  }
  if (state.domain.kind === 'custom') {
    return catalogData.domains.custom.enabled
      && catalogData.domains.custom.available
      && validateCustomDomainInput(state.domain.domain).valid;
  }
  return false;
}

function stepValid(i) {
  switch (i) {
    case 0: return nickCheck().valid && !!planObj() && planObj().available;
    case 1: return !!coreObj() && coreObj().available;
    case 2: {
      const c = coreObj(); const v = versionObj();
      return !!(c && v && v.available && c.versions.includes(state.version));
    }
    case 3: {
      const p = planObj();
      if (!p || !p.available) return false;
      return resourceWithinRange(p, settings, 'ram', state.ram).valid;
    }
    case 4: return validateSubdomain(state.subdomain, settings).valid && domainValid();
    case 5: return state.addons.every((id) => addonsById()[id] && addonsById()[id].available);
    case 6: return [0, 1, 2, 3, 4, 5].every(stepValid);
    case 7: return stepValid(6) && state.tosAccepted;
    default: return false;
  }
}

function reachable(i) {
  for (let j = 0; j < i; j++) if (!stepValid(j)) return false;
  return true;
}

// ---- render root ----
function render() {
  if (!catalogData) return;
  if (settings.maintenance && settings.maintenance.enabled) {
    renderMaintenance();
    return;
  }
  if (viewMode === 'completion') {
    renderCompletion();
    return;
  }
  renderWizard();
  renderSummary();
}

function renderMaintenance() {
  const panel = document.getElementById('configPanel');
  clear(panel);
  panel.appendChild(el('div', { class: 'loading-box' }, [
    el('div', { class: 'notice notice-warning', style: 'max-width:36rem;text-align:left;' }, [
      icon('alert-triangle'),
      el('div', {}, [
        el('div', { class: 'notice-title', text: 'Under maintenance' }),
        el('div', { class: 'notice-text', text: settings.maintenance.message || 'The configurator is temporarily unavailable.' })
      ])
    ])
  ]));
  document.getElementById('summaryAside').style.display = 'none';
}

function renderLoading() {
  const panel = document.getElementById('configPanel');
  clear(panel);
  panel.appendChild(el('div', { class: 'loading-box' }, [
    el('div', { class: 'spinner' }),
    el('p', { text: 'Loading configurations…' })
  ]));
  document.getElementById('summaryAside').style.display = 'none';
}

function renderLoadError(errors) {
  const panel = document.getElementById('configPanel');
  clear(panel);
  panel.appendChild(el('div', { class: 'notice notice-error', style: 'max-width:40rem;margin:0 auto;' }, [
    icon('alert-circle'),
    el('div', {}, [
      el('div', { class: 'notice-title', text: 'Could not load configuration data' }),
      el('div', { class: 'notice-text' }, [
        el('ul', { style: 'padding-left:1.25rem;display:flex;flex-direction:column;gap:0.4rem;margin-top:0.5rem;' },
          errors.map((e) => el('li', { text: e })))
      ]),
      el('button', { class: 'btn btn-primary btn-sm', style: 'margin-top:1rem;', onclick: () => location.reload() }, [
        icon('refresh'), 'Retry'
      ])
    ])
  ]));
  document.getElementById('summaryAside').style.display = 'none';
}

// ---- wizard ----
function renderWizard() {
  const panel = document.getElementById('configPanel');
  clear(panel);

  if (banner) {
    const type = banner.type === 'success' ? 'success' : (banner.type === 'info' ? 'info' : 'error');
    const iconName = type === 'success' ? 'check-circle' : (type === 'info' ? 'info' : 'alert-circle');
    panel.appendChild(el('div', { class: 'restore-banner notice notice-' + type }, [
      icon(iconName),
      el('div', {}, [
        el('div', { class: 'notice-title', text: banner.title }),
        banner.text ? el('div', { class: 'notice-text', text: banner.text }) : null,
        banner.lines && banner.lines.length ? el('ul', { class: 'notice-text', style: 'padding-left:1.25rem;margin-top:0.4rem;display:flex;flex-direction:column;gap:0.3rem;' },
          banner.lines.map((l) => el('li', { text: l }))) : null,
        banner.action ? el('button', { class: 'btn btn-glass btn-sm', style: 'margin-top:0.75rem;', onclick: banner.action.fn }, [banner.action.label]) : null
      ])
    ]));
  }

  panel.appendChild(buildStepper());
  panel.appendChild(buildStepBody(currentStep));
}

function buildStepper() {
  const stepper = el('div', { class: 'stepper', role: 'tablist' });
  STEPS.forEach((step, i) => {
    const isActive = i === currentStep;
    const done = i < currentStep && stepValid(i);
    const enabled = reachable(i) || i === currentStep;
    const num = el('span', { class: 'step-num' });
    if (done) num.appendChild(icon('check'));
    else num.textContent = String(i + 1);
    const btn = el('button', {
      type: 'button',
      class: 'step-btn' + (isActive ? ' active' : '') + (done ? ' done' : ''),
      role: 'tab',
      'aria-selected': String(isActive),
      disabled: !enabled,
      onclick: () => { if (enabled) goTo(i); }
    }, [num, el('span', { text: step.label })]);
    stepper.appendChild(btn);
  });

  const progress = (currentStep + 1) / STEPS.length * 100;
  return el('div', {}, [
    stepper,
    el('div', { class: 'progress-bar' }, [
      el('div', { class: 'progress-fill', style: `width:${progress}%` })
    ])
  ]);
}

const STEP_HEADINGS = {
  plan: ['Choose your plan', 'Start with a plan and your Minecraft nickname.'],
  core: ['Choose your server core', 'Select the server software that will run your world.'],
  version: ['Choose a Minecraft version', 'Pick the version supported by your selected core.'],
  resources: ['Configure resources', 'Adjust RAM within your plan\u2019s limits.'],
  domain: ['Choose your server address', 'Pick your subdomain, then a free or paid address, or use your own domain.'],
  addons: ['Select add-ons', 'Optional extras you can add to your server.'],
  review: ['Review your configuration', 'Check everything before you accept the terms.'],
  terms: ['Terms of Service', 'Read the terms and accept them to generate your configuration link.']
};

function buildStepBody(i) {
  const [title, desc] = STEP_HEADINGS[STEPS[i].id];
  const wrap = el('div', {});
  wrap.appendChild(el('div', { class: 'step-heading' }, [
    el('h2', { text: title, tabindex: '-1', id: 'stepHeading' }),
    el('p', { text: desc })
  ]));

  const body = el('div', { class: 'step-body' });
  switch (i) {
    case 0: body.appendChild(stepPlan()); break;
    case 1: body.appendChild(stepCore()); break;
    case 2: body.appendChild(stepVersion()); break;
    case 3: body.appendChild(stepResources()); break;
    case 4: body.appendChild(stepDomain()); break;
    case 5: body.appendChild(stepAddons()); break;
    case 6: body.appendChild(stepReview()); break;
    case 7: body.appendChild(stepTerms()); break;
  }
  wrap.appendChild(body);
  wrap.appendChild(buildNav(i));
  return wrap;
}

function buildNav(i) {
  const back = el('button', {
    class: 'btn btn-glass btn-sm',
    disabled: i === 0,
    onclick: () => goTo(i - 1)
  }, [icon('arrow-left'), 'Back']);

  let next;
  if (i === STEPS.length - 1) {
    next = el('button', {
      class: 'btn btn-accent',
      id: 'generateBtn',
      disabled: !stepValid(i),
      onclick: generate
    }, [icon('link'), 'Generate configuration link']);
  } else {
    next = el('button', {
      class: 'btn btn-primary',
      disabled: !stepValid(i),
      onclick: () => goTo(i + 1)
    }, ['Continue', icon('arrow-right')]);
  }

  const right = el('div', { class: 'step-nav-right' }, [next]);
  return el('div', { class: 'step-nav' }, [back, right]);
}

function goTo(i) {
  if (i < 0 || i >= STEPS.length) return;
  if (!reachable(i) && i !== currentStep) return;
  currentStep = i;
  render();
  const heading = document.getElementById('stepHeading');
  if (heading) heading.focus({ preventScroll: true });
  document.getElementById('configPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---- Step 0: plan + nickname ----
function stepPlan() {
  const wrap = el('div', {});
  const nick = nickCheck();
  const showNickErr = state.nickname !== '' && !nick.valid;

  const nickInput = el('input', {
    class: 'input' + (showNickErr ? ' has-error' : ''),
    id: 'nickInput',
    type: 'text',
    placeholder: 'e.g. Steve',
    value: state.nickname,
    autocomplete: 'nickname',
    spellcheck: 'false',
    'aria-label': settings.nickname.label
  });
  nickInput.addEventListener('input', (e) => {
    state.nickname = e.target.value.trimStart();
    banner = null;
    markChanged();
    const errEl = document.getElementById('nickError');
    const c = nickCheck();
    if (errEl) {
      errEl.textContent = (state.nickname && !c.valid) ? c.message : '';
      e.target.classList.toggle('has-error', state.nickname !== '' && !c.valid);
    }
    renderSummary();
  });
  nickInput.addEventListener('change', () => {
    state.nickname = state.nickname.trim();
    render();
  });

  wrap.appendChild(el('div', { class: 'field' }, [
    el('label', { class: 'field-label', for: 'nickInput', text: settings.nickname.label }),
    el('div', { class: 'input-with-icon' }, [icon('user'), nickInput]),
    el('div', { class: 'field-hint', text: settings.nickname.hint || '3–16 characters: letters, digits and underscores.' }),
    el('div', { class: 'field-error', id: 'nickError', text: showNickErr ? nick.message : '' })
  ]));

  wrap.appendChild(el('h3', { class: 'option-heading', text: 'Hosting plan', style: 'margin:1.5rem 0 0.75rem;font-size:1rem;font-weight:800;' }));

  const grid = el('div', { class: 'option-grid' });
  for (const plan of catalogData.plans.plans) {
    const selected = state.plan === plan.id;
    const disabled = !plan.available;
    const card = el('button', {
      type: 'button',
      class: 'option-card' + (selected ? ' is-selected' : '') + (disabled ? ' is-disabled' : ''),
      'aria-pressed': String(selected),
      disabled,
      onclick: () => selectPlan(plan.id)
    }, [
      el('span', { class: 'check-mark' }, [icon('check')]),
      el('span', { class: 'option-card-top' }, [
        el('span', { class: 'option-icon' }, [icon(plan.custom ? 'server' : 'cpu')]),
        plan.custom ? el('span', { class: 'badge badge-custom', text: 'Build your own' }) : el('span', { class: 'chip price', text: plan.price > 0 ? fmt(plan.price) : 'Free' })
      ]),
      el('span', { class: 'option-title', text: plan.name }),
      el('span', { class: 'option-desc', text: plan.description || '' }),
      el('span', { class: 'option-meta' }, [
        el('span', { class: 'chip', text: `${plan.resources.ram} GB RAM` })
      ])
    ]);
    grid.appendChild(card);
  }
  wrap.appendChild(grid);
  return wrap;
}

function selectPlan(id) {
  const plan = plansById()[id];
  if (!plan || !plan.available) return;
  banner = null;
  if (state.plan !== id) {
    state.plan = id;
    state.ram = plan.resources.ram;
  }
  markChanged();
  render();
}

// ---- Step 1: core ----
function stepCore() {
  const grid = el('div', { class: 'option-grid two' });
  for (const core of catalogData.versions.cores) {
    const selected = state.core === core.id;
    const disabled = !core.available;
    const card = el('button', {
      type: 'button',
      class: 'option-card' + (selected ? ' is-selected' : '') + (disabled ? ' is-disabled' : ''),
      'aria-pressed': String(selected),
      disabled,
      onclick: () => selectCore(core.id)
    }, [
      el('span', { class: 'check-mark' }, [icon('check')]),
      el('span', { class: 'option-card-top' }, [
        el('span', { class: 'option-icon' }, [icon('cpu')]),
        !core.available ? el('span', { class: 'badge badge-unavailable', text: 'Unavailable' }) : null
      ]),
      el('span', { class: 'option-title', text: core.name }),
      el('span', { class: 'option-desc', text: core.description || '' })
    ]);
    grid.appendChild(card);
  }
  return grid;
}

function firstCompatibleVersion(core) {
  for (const ver of catalogData.versions.minecraft) {
    if (ver.available && core.versions.includes(ver.id)) return ver.id;
  }
  return null;
}

function selectCore(id) {
  const core = coresById()[id];
  if (!core || !core.available) return;
  banner = null;
  state.core = id;
  if (!state.version || !core.versions.includes(state.version)) {
    state.version = firstCompatibleVersion(core);
  }
  markChanged();
  render();
}

// ---- Step 2: version ----
function stepVersion() {
  const core = coreObj();
  const wrap = el('div', {});
  if (!core) return wrap;

  wrap.appendChild(el('div', { class: 'notice notice-info', style: 'margin-bottom:1rem;' }, [
    icon('cpu'),
    el('div', {}, [
      el('div', { class: 'notice-title', text: `Versions supported by ${core.name}` }),
      el('div', { class: 'notice-text', text: 'Unsupported or unavailable versions are disabled.' })
    ])
  ]));

  const grid = el('div', { class: 'option-grid two' });
  for (const ver of catalogData.versions.minecraft) {
    const compatible = core.versions.includes(ver.id);
    const disabled = !ver.available || !compatible;
    const selected = state.version === ver.id;
    const card = el('button', {
      type: 'button',
      class: 'option-card' + (selected ? ' is-selected' : '') + (disabled ? ' is-disabled' : ''),
      'aria-pressed': String(selected),
      disabled,
      onclick: () => selectVersion(ver.id)
    }, [
      el('span', { class: 'check-mark' }, [icon('check')]),
      el('span', { class: 'option-card-top' }, [
        el('span', { class: 'option-icon' }, [icon('package')]),
        !compatible ? el('span', { class: 'badge badge-unavailable', text: 'Not supported' }) : (!ver.available ? el('span', { class: 'badge badge-unavailable', text: 'Unavailable' }) : null)
      ]),
      el('span', { class: 'option-title', text: ver.label || ver.id })
    ]);
    grid.appendChild(card);
  }
  wrap.appendChild(grid);
  return wrap;
}

function selectVersion(id) {
  const ver = versionsById()[id];
  const core = coreObj();
  if (!ver || !ver.available || !core || !core.versions.includes(id)) return;
  banner = null;
  state.version = id;
  markChanged();
  render();
}

// ---- Step 3: resources ----
function stepResources() {
  const plan = planObj();
  const wrap = el('div', {});
  if (!plan) return wrap;

  if (!settings.resources.customSelection) {
    wrap.appendChild(el('div', { class: 'notice notice-info' }, [
      icon('memory'),
      el('div', {}, [
        el('div', { class: 'notice-title', text: 'Fixed resources' }),
        el('div', { class: 'notice-text', text: `${plan.name} includes ${plan.resources.ram} GB RAM.` })
      ])
    ]));
    return wrap;
  }

  wrap.appendChild(buildResourceBlock('ram'));
  return wrap;
}

function buildResourceBlock(key) {
  const plan = planObj();
  const cfg = settings.resources[key];
  const r = effectiveResourceRange(plan, settings, key);
  const value = state[key];
  const included = plan.resources[key];
  const extraSteps = (value - included) / r.step;
  const extraCost = Math.round(extraSteps * r.pricePerExtraStep * 100) / 100;

  const iconName = key === 'ram' ? 'memory' : 'hard-drive';

  const valueNum = el('span', { class: 'num', text: String(value) });
  const valueEl = el('span', { class: 'resource-value' }, [valueNum, el('span', { class: 'unit', text: ' ' + cfg.unit })]);

  const minus = el('button', {
    type: 'button', class: 'stepper-btn', 'aria-label': `Decrease ${cfg.label}`,
    disabled: value <= r.min
  }, [icon('minus')]);
  const plus = el('button', {
    type: 'button', class: 'stepper-btn', 'aria-label': `Increase ${cfg.label}`,
    disabled: value >= r.max
  }, [icon('plus')]);

  const range = el('input', {
    type: 'range', class: 'range-input',
    min: String(r.min), max: String(r.max), step: String(r.step),
    value: String(value),
    'aria-label': cfg.label
  });

  const extraText = extraCost > 0 ? `+${fmt(extraCost)} ${formatPeriod(settings)}` : (extraSteps > 0 ? 'included in upgrade' : 'included');

  const extraEl = el('span', { class: 'extra', text: extraText });
  const rangeInfo = el('span', { text: `${r.min}–${r.max} ${cfg.unit}` });

  function refresh() {
    valueNum.textContent = String(state[key]);
    const es = (state[key] - included) / r.step;
    const ec = Math.round(es * r.pricePerExtraStep * 100) / 100;
    extraEl.textContent = ec > 0 ? `+${fmt(ec)} ${formatPeriod(settings)}` : (es > 0 ? 'included in upgrade' : 'included');
    minus.disabled = state[key] <= r.min;
    plus.disabled = state[key] >= r.max;
    range.value = String(state[key]);
    const pct = r.max > r.min ? Math.round(((state[key] - r.min) / (r.max - r.min)) * 100) : 0;
    range.style.setProperty('--pct', `${pct}%`);
  }

  minus.addEventListener('click', () => { banner = null; clampResource(key, state[key] - r.step); markChanged(); refresh(); renderSummary(); });
  plus.addEventListener('click', () => { banner = null; clampResource(key, state[key] + r.step); markChanged(); refresh(); renderSummary(); });
  range.addEventListener('input', () => { banner = null; clampResource(key, Number(range.value)); markChanged(); refresh(); renderSummary(); });

  refresh();

  return el('div', { class: 'resource-block' }, [
    el('div', { class: 'resource-head' }, [
      el('span', { class: 'resource-title' }, [icon(iconName), el('span', { text: cfg.label })]),
      valueEl
    ]),
    el('div', { class: 'resource-control' }, [minus, range, plus]),
    el('div', { class: 'resource-foot' }, [
      rangeInfo,
      extraEl
    ])
  ]);
}

// ---- Step 4: domain ----
function buildSubdomainField() {
  const check = validateSubdomain(state.subdomain, settings);
  const showErr = state.subdomain !== '' && !check.valid;
  const input = el('input', {
    class: 'input' + (showErr ? ' has-error' : ''),
    id: 'subdomainInput',
    type: 'text',
    placeholder: 'your-server',
    value: state.subdomain,
    spellcheck: 'false',
    autocomplete: 'off',
    'aria-label': (settings.subdomain && settings.subdomain.label) || 'Server subdomain'
  });
  input.addEventListener('input', (e) => {
    state.subdomain = e.target.value.trimStart();
    banner = null;
    markChanged();
    const c = validateSubdomain(state.subdomain, settings);
    const errEl = document.getElementById('subdomainError');
    if (errEl) {
      errEl.textContent = (state.subdomain && !c.valid) ? c.message : '';
      e.target.classList.toggle('has-error', state.subdomain !== '' && !c.valid);
    }
    renderSummary();
  });
  input.addEventListener('change', () => {
    state.subdomain = state.subdomain.trim();
    render();
  });

  return el('div', { class: 'field', style: 'margin-bottom:1.25rem;' }, [
    el('label', { class: 'field-label', for: 'subdomainInput', text: (settings.subdomain && settings.subdomain.label) || 'Server subdomain' }),
    el('div', { class: 'input-with-icon' }, [icon('globe'), input]),
    el('div', { class: 'field-hint', text: (settings.subdomain && settings.subdomain.hint) || 'Letters, digits and hyphens.' }),
    el('div', { class: 'field-error', id: 'subdomainError', text: showErr ? check.message : '' })
  ]);
}

function stepDomain() {
  const wrap = el('div', {});
  const label = subdomainValue();

  wrap.appendChild(buildSubdomainField());

  const grid = el('div', { class: 'option-grid' });

  for (const preset of catalogData.domains.presets) {
    const selected = state.domain.kind === 'preset' && state.domain.id === preset.id;
    const disabled = !preset.available;
    const hostname = label ? `${label}.${preset.baseDomain}` : `<subdomain>.${preset.baseDomain}`;
    const tierBadge = preset.tier === 'free'
      ? el('span', { class: 'badge badge-free', text: 'Free' })
      : el('span', { class: 'badge badge-paid', text: 'Paid' });

    const card = el('button', {
      type: 'button',
      class: 'option-card' + (selected ? ' is-selected' : '') + (disabled ? ' is-disabled' : ''),
      'aria-pressed': String(selected),
      disabled,
      onclick: () => selectDomainPreset(preset.id)
    }, [
      el('span', { class: 'check-mark' }, [icon('check')]),
      el('span', { class: 'option-card-top' }, [
        el('span', { class: 'option-icon' }, [icon('globe')]),
        el('span', {}, [tierBadge])
      ]),
      el('span', { class: 'option-title', text: preset.name }),
      el('span', { class: 'option-desc', text: preset.description || '' }),
      el('span', { class: 'option-meta' }, [
        el('span', { class: 'chip mono', text: hostname }),
        preset.price > 0 ? el('span', { class: 'chip price', text: fmt(preset.price) }) : null
      ])
    ]);
    grid.appendChild(card);
  }

  // Custom domain option
  const custom = catalogData.domains.custom;
  const customSelected = state.domain.kind === 'custom';
  const customDisabled = !custom.enabled || !custom.available;
  const customCard = el('button', {
    type: 'button',
    class: 'option-card' + (customSelected ? ' is-selected' : '') + (customDisabled ? ' is-disabled' : ''),
    'aria-pressed': String(customSelected),
    disabled: customDisabled,
    onclick: () => selectCustomDomain()
  }, [
    el('span', { class: 'check-mark' }, [icon('check')]),
    el('span', { class: 'option-card-top' }, [
      el('span', { class: 'option-icon' }, [icon('globe')]),
      el('span', { class: 'badge badge-custom', text: 'Custom' })
    ]),
    el('span', { class: 'option-title', text: custom.name || 'Custom domain' }),
    el('span', { class: 'option-desc', text: custom.description || 'Use your own domain with a CNAME record.' }),
    el('span', { class: 'option-meta' }, [
      custom.price > 0 ? el('span', { class: 'chip price', text: fmt(custom.price) }) : null
    ])
  ]);
  grid.appendChild(customCard);
  wrap.appendChild(grid);

  if (customSelected) {
    wrap.appendChild(buildCustomDomainInput());
  }

  return wrap;
}

function buildCustomDomainInput() {
  const rawDomain = typeof state.domain.domain === 'string' ? state.domain.domain : '';
  const check = validateCustomDomainInput(rawDomain);
  const showErr = rawDomain !== '' && !check.valid;
  const label = subdomainValue();
  const primary = catalog.primaryFreeDomain(catalogData);

  const previewText = (c) => {
    const target = (c && c.valid) ? c.value : rawDomain.toLowerCase();
    if (label && primary && target) return `CNAME ${label}.${target} -> ${label}.${primary.baseDomain}`;
    return '';
  };

  let errEl = null;
  let previewEl = null;

  const input = el('input', {
    class: 'input' + (showErr ? ' has-error' : ''),
    id: 'customDomainInput',
    type: 'text',
    placeholder: 'example.com',
    value: rawDomain,
    spellcheck: 'false',
    'aria-label': 'Custom domain'
  });
  input.addEventListener('input', (e) => {
    state.domain.domain = e.target.value.trimStart();
    banner = null;
    markChanged();
    const c = validateCustomDomainInput(state.domain.domain);
    if (errEl) {
      errEl.textContent = (state.domain.domain && !c.valid) ? c.message : '';
      e.target.classList.toggle('has-error', state.domain.domain !== '' && !c.valid);
    }
    if (previewEl) previewEl.textContent = previewText(c);
    renderSummary();
  });
  input.addEventListener('change', () => {
    state.domain.domain = state.domain.domain.trim();
    render();
  });

  errEl = el('div', { class: 'field-error', id: 'domainError', text: showErr ? check.message : '' });

  const box = el('div', { class: 'field', style: 'margin-top:1rem;' }, [
    el('label', { class: 'field-label', for: 'customDomainInput', text: 'Your base domain' }),
    el('div', { class: 'input-with-icon' }, [icon('globe'), input]),
    el('div', { class: 'field-hint', text: 'Enter only the base domain, e.g. example.com (no protocol or path).' }),
    errEl
  ]);

  if (label && primary) {
    previewEl = el('div', { class: 'notice-text', text: previewText(check) });
    box.appendChild(el('div', { class: 'notice notice-info', style: 'margin-top:0.75rem;' }, [
      icon('link'),
      el('div', {}, [
        el('div', { class: 'notice-title', text: 'DNS instruction' }),
        previewEl
      ])
    ]));
  }

  return box;
}

function selectDomainPreset(id) {
  const preset = presetsById()[id];
  if (!preset || !preset.available) return;
  banner = null;
  state.domain = { kind: 'preset', id, domain: typeof state.domain.domain === 'string' ? state.domain.domain : '' };
  markChanged();
  render();
}

function selectCustomDomain() {
  const custom = catalogData.domains.custom;
  if (!custom.enabled || !custom.available) return;
  banner = null;
  state.domain = { kind: 'custom', id: null, domain: typeof state.domain.domain === 'string' ? state.domain.domain : '' };
  markChanged();
  render();
}

// ---- Step 5: addons ----
function stepAddons() {
  const grid = el('div', { class: 'option-grid' });
  for (const addon of catalogData.addons.addons) {
    const selected = state.addons.includes(addon.id);
    const disabled = !addon.available;
    const card = el('button', {
      type: 'button',
      class: 'option-card' + (selected ? ' is-selected' : '') + (disabled ? ' is-disabled' : ''),
      'aria-pressed': String(selected),
      disabled,
      onclick: () => toggleAddon(addon.id)
    }, [
      el('span', { class: 'check-mark' }, [icon('check')]),
      el('span', { class: 'option-card-top' }, [
        el('span', { class: 'option-icon' }, [icon('package')]),
        el('span', { class: 'chip price', text: addon.price > 0 ? fmt(addon.price) : 'Included' })
      ]),
      el('span', { class: 'option-title', text: addon.name }),
      el('span', { class: 'option-desc', text: addon.description || '' })
    ]);
    grid.appendChild(card);
  }
  return grid;
}

function toggleAddon(id) {
  const addon = addonsById()[id];
  if (!addon || !addon.available) return;
  banner = null;
  if (state.addons.includes(id)) state.addons = state.addons.filter((x) => x !== id);
  else state.addons.push(id);
  markChanged();
  render();
}

// ---- Step 6: review ----
function stepReview() {
  const wrap = el('div', {});
  const plan = planObj();
  const core = coreObj();
  const version = versionObj();
  const breakdown = computePriceBreakdown(buildPayload(), catalogData);
  const domainInfo = resolveDomainInfo(buildPayload(), catalogData);

  const section = (title, editStep, content) => el('div', { class: 'review-section' }, [
    el('div', { class: 'review-section-head' }, [
      el('h3', { text: title }),
      el('button', { type: 'button', class: 'edit-link', onclick: () => goTo(editStep) }, [icon('edit'), 'Edit'])
    ]),
    el('div', { class: 'review-box' }, [content])
  ]);

  const line = (k, v) => el('div', { class: 'line' }, [el('span', { class: 'k', text: k }), el('span', { class: 'v', text: v })]);

  wrap.appendChild(section('Owner', 0, el('div', { class: 'review-lines' }, [
    line('Minecraft nickname', state.nickname),
    line('Subdomain', subdomainValue() || '—')
  ])));

  wrap.appendChild(section('Plan', 0, el('div', { class: 'review-lines' }, [
    line('Plan', plan ? plan.name : '—'),
    line('Base price', plan ? (plan.price > 0 ? fmt(plan.price) : 'Included') : '—')
  ])));

  wrap.appendChild(section('Server', 1, el('div', { class: 'review-lines' }, [
    line('Core', core ? core.name : '—'),
    line('Minecraft version', version ? (version.label || version.id) : '—')
  ])));

  wrap.appendChild(section('Resources', 3, el('div', { class: 'review-lines' }, [
    line('RAM', `${state.ram} ${settings.resources.ram.unit}`)
  ])));

  let domainLines;
  if (domainInfo.kind === 'preset') {
    domainLines = el('div', { class: 'review-lines' }, [
      line('Address', domainInfo.hostname || '—'),
      line('Type', domainInfo.preset && domainInfo.preset.tier === 'free' ? 'Free' : 'Paid')
    ]);
  } else {
    domainLines = el('div', { class: 'review-lines' }, [
      line('Address', domainInfo.hostname || '—'),
      line('Type', 'Custom domain'),
      ...(domainInfo.target ? [line('CNAME', `${domainInfo.hostname} -> ${domainInfo.target}`)] : [])
    ]);
  }
  wrap.appendChild(section('Domain', 4, domainLines));

  const addonNames = state.addons.map((id) => { const a = addonsById()[id]; return a ? a.name : id; });
  wrap.appendChild(section('Add-ons', 5, el('div', { class: 'review-lines' }, [
    addonNames.length ? addonNames.map((n) => line('', n)) : [line('Add-ons', 'none')]
  ])));

  wrap.appendChild(section('Price', 6, el('div', { class: 'review-lines' }, [
    ...breakdown.lines.map((l) => line(l.label, l.amount > 0 ? fmt(l.amount) : 'Included')),
    el('hr', { class: 'summary-divider' }),
    el('div', { class: 'line' }, [
      el('span', { class: 'k', text: 'Total estimated price' }),
      el('span', { class: 'v' }, [el('strong', { text: fmt(breakdown.total) }), ' ', el('span', { class: 'field-hint', text: formatPeriod(settings) })])
    ])
  ])));

  return wrap;
}

// ---- Step 7: terms ----
function stepTerms() {
  const wrap = el('div', {});
  const termsUrl = (settings.terms && settings.terms.url) || '';
  const termsLabel = (settings.terms && settings.terms.label) || 'I have read and agree to the Terms of Service.';

  if (termsUrl) {
    wrap.appendChild(el('div', { class: 'tos-frame-wrap' }, [
      el('iframe', {
        class: 'tos-frame',
        src: termsUrl,
        title: 'Terms of Service',
        loading: 'lazy'
      })
    ]));
    wrap.appendChild(el('div', { class: 'tos-open' }, [
      el('a', { class: 'edit-link', href: termsUrl, target: '_blank', rel: 'noopener noreferrer' }, [
        icon('external'), 'Open Terms of Service in a new tab'
      ])
    ]));
  } else {
    wrap.appendChild(el('div', { class: 'notice notice-warning' }, [
      icon('alert-triangle'),
      el('div', {}, [
        el('div', { class: 'notice-title', text: 'Terms of Service unavailable' }),
        el('div', { class: 'notice-text', text: 'The Terms of Service link is not configured.' })
      ])
    ]));
  }

  const cb = el('input', { type: 'checkbox', id: 'tosCheck', class: 'tos-checkbox' });
  cb.checked = state.tosAccepted;
  cb.addEventListener('change', () => {
    state.tosAccepted = cb.checked;
    banner = null;
    markChanged();
    const genBtn = document.getElementById('generateBtn');
    if (genBtn) genBtn.disabled = !stepValid(7);
  });

  wrap.appendChild(el('label', { class: 'tos-agree', for: 'tosCheck' }, [
    cb,
    el('span', { text: termsLabel })
  ]));

  if (!state.tosAccepted) {
    wrap.appendChild(el('div', { class: 'field-hint', text: 'You must accept the Terms of Service to generate your configuration link.' }));
  }

  return wrap;
}

// ---- payload ----
function buildPayload() {
  return {
    schema_version: SHARE_SCHEMA_VERSION,
    nickname: state.nickname,
    subdomain: subdomainValue(),
    plan: state.plan,
    core: state.core,
    minecraft_version: state.version,
    resources: { ram: state.ram },
    domain: state.domain.kind === 'custom'
      ? { kind: 'custom', domain: validateCustomDomainInput(state.domain.domain).value }
      : { kind: 'preset', id: state.domain.id },
    addons: [...state.addons],
    tos_accepted: state.tosAccepted === true
  };
}

function generate() {
  if (!stepValid(7)) return;
  const payload = buildPayload();
  const res = validateConfiguration(payload, catalogData);
  if (res.status !== 'valid') {
    banner = { type: 'error', title: 'Your configuration is not valid yet', lines: res.errors.map((e) => e.message) };
    render();
    return;
  }
  generatedPayload = res.normalized;
  saveDraft();
  viewMode = 'completion';
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---- summary sidebar ----
function renderSummary() {
  const aside = document.getElementById('summaryAside');
  if (viewMode === 'completion') { aside.style.display = 'none'; return; }
  aside.style.display = '';

  const breakdown = computePriceBreakdown(buildPayload(), catalogData);
  const plan = planObj();
  const core = coreObj();
  const version = versionObj();

  const row = (k, v) => el('div', { class: 'summary-row' }, [
    el('span', { class: 'k', text: k }),
    el('span', { class: 'v' + (v ? '' : ' empty'), text: v || 'Not selected' })
  ]);

  let domainText = 'Not selected';
  if (state.domain.kind === 'preset') {
    const p = presetsById()[state.domain.id];
    domainText = p ? `${p.name}${subdomainValue() ? ' — ' + subdomainValue() + '.' + p.baseDomain : ''}` : 'Not selected';
  } else if (state.domain.kind === 'custom') {
    const d = validateCustomDomainInput(state.domain.domain);
    domainText = d.valid && subdomainValue() ? `${subdomainValue()}.${d.value}` : 'Custom domain';
  }

  const addonText = state.addons.length
    ? state.addons.map((id) => { const a = addonsById()[id]; return a ? a.name : id; }).join(', ')
    : 'None';

  clear(aside);
  aside.appendChild(el('div', { class: 'summary-card glass-card' }, [
    el('div', { class: 'summary-title' }, [icon('server'), 'Your server']),
    el('div', { class: 'summary-list' }, [
      row('Nickname', state.nickname || null),
      row('Plan', plan ? plan.name : null),
      row('Core', core ? core.name : null),
      row('Version', version ? (version.label || version.id) : null),
      row('RAM', state.ram ? `${state.ram} ${settings.resources.ram.unit}` : null),
      row('Domain', domainText),
      row('Add-ons', addonText)
    ]),
    el('hr', { class: 'summary-divider' }),
    el('div', { class: 'summary-total' }, [
      el('span', { class: 'k', text: 'Total' }),
      el('div', {}, [
        el('div', { class: 'amount', text: fmt(breakdown.total) }),
        el('div', { class: 'period', text: formatPeriod(settings) })
      ])
    ])
  ]));
}

// ---- completion ----
function renderCompletion() {
  const panel = document.getElementById('configPanel');
  clear(panel);
  document.getElementById('summaryAside').style.display = 'none';

  const breakdown = computePriceBreakdown(generatedPayload, catalogData);
  const adminUrl = buildAdminUrl(generatedPayload);
  const configUrl = buildConfiguratorShareUrl(generatedPayload);
  const summaryText = buildSummaryText(generatedPayload, catalogData, breakdown);
  const domainInfo = resolveDomainInfo(generatedPayload, catalogData);

  const plan = plansById()[generatedPayload.plan];
  const core = coresById()[generatedPayload.core];
  const version = versionsById()[generatedPayload.minecraft_version];
  const addonNames = generatedPayload.addons.map((id) => { const a = addonsById()[id]; return a ? a.name : id; });

  const paymentNote = `${generatedPayload.nickname} — ${plan ? plan.name : generatedPayload.plan}${domainInfo.hostname ? ' — ' + domainInfo.hostname : ''}`;
  const paymentUrl = buildPaymentUrl(settings, breakdown.total, paymentNote);
  const paymentMessage = (settings.payment && settings.payment.message) || 'Pay only after the admin approved your configuration.';

  const shareRow = (label, value, btnLabel, btnClass) => {
    const input = el('input', { class: 'input', readonly: 'readonly', value, 'aria-label': label });
    const btn = el('button', { class: 'btn ' + btnClass, onclick: () => doCopy(btn, value) }, [icon('copy'), btnLabel]);
    return el('div', { class: 'share-field' }, [
      el('div', { class: 'field-label', text: label }),
      el('div', { class: 'share-box' }, [input, btn])
    ]);
  };

  const copySummaryBtn = el('button', { class: 'btn btn-glass', onclick: () => doCopy(copySummaryBtn, summaryText) }, [icon('copy'), 'Copy summary']);
  const editBtn = el('button', { class: 'btn btn-glass', onclick: editConfiguration }, [icon('edit'), 'Edit configuration']);
  const paymentCopyBtn = el('button', { class: 'btn btn-glass', onclick: () => doCopy(paymentCopyBtn, paymentUrl || '') }, [icon('copy'), 'Copy payment link']);

  const shareMessage = `${settings.hostingName} — my server request: ${plan ? plan.name : generatedPayload.plan} plan, ${generatedPayload.resources.ram} ${settings.resources.ram.unit} RAM${domainInfo.hostname ? `, ${domainInfo.hostname}` : ''}.`;
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(shareMessage + '\n' + adminUrl)}`;
  const telegramUrl = `https://t.me/share/url?url=${encodeURIComponent(adminUrl)}&text=${encodeURIComponent(shareMessage)}`;
  const mailtoUrl = `mailto:?subject=${encodeURIComponent(settings.hostingName + ' server request')}&body=${encodeURIComponent(shareMessage + '\n\n' + adminUrl)}`;
  const discordMessage = `${shareMessage}\n${adminUrl}`;
  const discordBtn = el('button', { type: 'button', class: 'btn btn-glass btn-sm', onclick: () => doCopy(discordBtn, discordMessage) }, [icon('message-square'), 'Discord']);
  const shareButtons = [
    el('a', { class: 'btn btn-glass btn-sm', href: whatsappUrl, target: '_blank', rel: 'noopener noreferrer' }, [icon('message-circle'), 'WhatsApp']),
    el('a', { class: 'btn btn-glass btn-sm', href: telegramUrl, target: '_blank', rel: 'noopener noreferrer' }, [icon('send'), 'Telegram']),
    discordBtn,
    el('a', { class: 'btn btn-glass btn-sm', href: mailtoUrl }, [icon('mail'), 'Email'])
  ];
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    const nativeShareBtn = el('button', {
      type: 'button',
      class: 'btn btn-glass btn-sm',
      onclick: () => { navigator.share({ title: settings.hostingName, text: shareMessage, url: adminUrl }).catch(() => {}); }
    }, [icon('share'), 'Share…']);
    shareButtons.push(nativeShareBtn);
  }

  const line = (k, v) => el('div', { class: 'line' }, [el('span', { class: 'k', text: k }), el('span', { class: 'v', text: v })]);

  panel.appendChild(el('div', { class: 'completion-panel glass-card' }, [
    el('div', { class: 'completion-icon' }, [icon('check-circle')]),
    el('h2', { text: 'Your configuration is ready' }),
    el('p', { text: 'Copy the admin link below and send it to a LANVEX administrator to request your server.' }),
    shareRow('Admin review link', adminUrl, 'Copy admin link', 'btn-accent'),
    shareRow('Your configuration link', configUrl, 'Copy link', 'btn-glass'),
    el('div', { class: 'share-actions' }, [copySummaryBtn, editBtn]),
    el('div', { class: 'completion-summary' }, [
      el('h3', { text: 'Summary' }),
      el('div', { class: 'review-lines' }, [
        line('Plan', plan ? plan.name : generatedPayload.plan),
        line('Core', core ? core.name : generatedPayload.core),
        line('Minecraft version', version ? (version.label || version.id) : generatedPayload.minecraft_version),
        line('RAM', `${generatedPayload.resources.ram} ${settings.resources.ram.unit}`),
        line('Subdomain', generatedPayload.subdomain || '—'),
        line('Domain', domainInfo.hostname || generatedPayload.domain.id || generatedPayload.domain.domain),
        line('Add-ons', addonNames.length ? addonNames.join(', ') : 'none'),
        el('hr', { class: 'summary-divider' }),
        ...breakdown.lines.map((l) => line(l.label, l.amount > 0 ? fmt(l.amount) : 'Included')),
        el('div', { class: 'line' }, [
          el('span', { class: 'k', text: 'Total estimated price' }),
          el('span', { class: 'v' }, [el('strong', { text: fmt(breakdown.total) }), ' ', el('span', { class: 'field-hint', text: formatPeriod(settings) })])
        ])
      ])
    ]),
    domainInfo.kind === 'custom' && domainInfo.target ? el('div', { class: 'notice notice-info', style: 'margin-bottom:1.5rem;text-align:left;' }, [
      icon('link'),
      el('div', {}, [
        el('div', { class: 'notice-title', text: 'Custom domain setup' }),
        el('div', { class: 'notice-text', text: `Add a CNAME record ${domainInfo.hostname} pointing to ${domainInfo.target} at your domain registrar.` })
      ])
    ]) : null,
    paymentUrl ? el('div', { class: 'payment-section' }, [
      el('h3', {}, [icon('shield'), 'Payment']),
      el('p', { class: 'payment-message', text: paymentMessage }),
      el('div', { class: 'payment-actions' }, [
        el('a', { class: 'btn btn-accent', href: paymentUrl, target: '_blank', rel: 'noopener noreferrer' }, [
          icon('external'), `Pay ${fmt(breakdown.total)} via ${(settings.payment && settings.payment.provider) || 'Revolut'}`
        ]),
        paymentCopyBtn
      ])
    ]) : null,
    el('div', { class: 'share-section' }, [
      el('h3', {}, [icon('share'), 'Share via messenger']),
      el('p', { class: 'payment-message', text: 'Send your request to the administrator or share it with your community.' }),
      el('div', { class: 'share-buttons' }, shareButtons)
    ]),
    el('div', { class: 'instructions' }, [
      el('h3', {}, [icon('send'), 'How to request your server']),
      el('ol', {}, [
        el('li', { text: 'Copy the admin review link and the readable summary.' }),
        el('li', { text: 'Send them to a LANVEX administrator through your existing contact channel.' }),
        el('li', { text: 'Wait for the administrator to approve your configuration.' }),
        el('li', { text: 'Pay only after the admin approved your configuration.' })
      ])
    ])
  ]));
}

async function doCopy(btn, text) {
  try {
    await copyText(text);
    const originalHTML = btn.innerHTML;
    btn.textContent = 'Copied!';
    btn.classList.add('copied');
    setTimeout(() => { btn.innerHTML = originalHTML; btn.classList.remove('copied'); }, 2000);
  } catch (e) {
    const originalHTML = btn.innerHTML;
    btn.textContent = 'Copy failed';
    setTimeout(() => { btn.innerHTML = originalHTML; }, 2000);
  }
}

function editConfiguration() {
  viewMode = 'wizard';
  generatedPayload = null;
  banner = null;
  clearHash();
  currentStep = 6;
  saveDraft();
  render();
}

function resetConfiguration() {
  state.nickname = '';
  state.subdomain = '';
  state.plan = null;
  state.core = null;
  state.version = null;
  state.ram = 0;
  state.domain = { kind: null, id: null, domain: '' };
  state.addons = [];
  state.tosAccepted = false;
  generatedPayload = null;
  banner = null;
  viewMode = 'wizard';
  currentStep = 0;
  clearHash();
  clearDraft();
  render();
}

// ---- restore from URL ----
function applyNormalized(n) {
  state.nickname = n.nickname;
  state.subdomain = n.subdomain || '';
  state.plan = n.plan;
  state.core = n.core;
  state.version = n.minecraft_version;
  state.ram = n.resources.ram;
  state.domain = n.domain.kind === 'custom'
    ? { kind: 'custom', id: null, domain: n.domain.domain }
    : { kind: 'preset', id: n.domain.id, domain: '' };
  state.addons = [...n.addons];
  state.tosAccepted = n.tos_accepted === true;
}

function restoreFromFragment() {
  const encoded = extractEncoded(window.location.hash);
  if (!encoded) return;
  const dec = decodeConfiguration(encoded);
  if (!dec.ok) {
    banner = { type: 'error', title: 'Invalid configuration link', text: dec.error };
    clearHash();
    return;
  }
  const res = validateConfiguration(dec.payload, catalogData);
  if (res.status === 'valid') {
    applyNormalized(res.normalized);
    clearHash();
    saveDraft();
    currentStep = 6;
    banner = { type: 'success', title: 'Configuration restored', text: 'This configuration was loaded from a shared link. You can review it or edit any step.' };
  } else {
    banner = {
      type: 'error',
      title: res.status === 'outdated' ? 'This configuration is outdated' : 'This configuration is invalid',
      text: 'The shared link could not be applied. Please start a new configuration.',
      lines: res.errors.map((e) => e.message)
    };
    clearHash();
  }
}

// ---- boot ----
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
  document.getElementById('hostingName').textContent = settings.hostingName || 'LANVEX Hosting';
  document.getElementById('footerName').textContent = settings.hostingName || 'LANVEX Hosting';
  document.getElementById('heroTitle').textContent = settings.configurator.title || 'Configure your Minecraft server';
  document.getElementById('heroSubtitle').textContent = settings.configurator.subtitle || '';
  document.title = `${settings.hostingName || 'LANVEX Hosting'} — Server Configurator`;

  if (extractEncoded(window.location.hash)) {
    restoreFromFragment();
  } else if (loadDraft()) {
    banner = {
      type: 'info',
      title: 'Draft restored',
      text: 'We restored your previous progress on this device. Continue below or start over.',
      action: { label: 'Start over', fn: resetConfiguration }
    };
  }
  render();

  window.addEventListener('hashchange', () => {
    const encoded = extractEncoded(window.location.hash);
    if (!encoded) return;
    restoreFromFragment();
    render();
  });
}

init();
