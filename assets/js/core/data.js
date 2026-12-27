// data.js — loads and structurally validates the JSON configuration catalog.
const CONFIG_FILES = {
  settings: 'settings.json',
  plans: 'plans.json',
  addons: 'addons.json',
  domains: 'domains.json',
  versions: 'versions.json'
};

function configUrl(name) {
  return new URL(`../../../config/${name}`, import.meta.url).href;
}

async function fetchJson(url) {
  let res;
  try {
    res = await fetch(url, { cache: 'no-store' });
  } catch (e) {
    throw new Error(`Network error while loading ${url}`);
  }
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} while loading ${url}`);
  }
  try {
    return await res.json();
  } catch (e) {
    throw new Error(`Invalid JSON in ${url}: ${e.message}`);
  }
}

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function num(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function int(v) {
  return typeof v === 'number' && Number.isInteger(v);
}

function nonNegInt(v) {
  return int(v) && v >= 0;
}

function nonNegNum(v) {
  return num(v) && v >= 0;
}

// Structural validation of each file. Throws an Error with a human-readable message.
function validateSettings(s) {
  const err = (m) => { throw new Error(`settings.json: ${m}`); };
  if (!isObj(s)) err('must be a JSON object');
  if (typeof s.hostingName !== 'string' || !s.hostingName) err('hostingName is required');
  if (typeof s.siteName !== 'string') err('siteName must be a string');
  if (!isObj(s.currency) || typeof s.currency.code !== 'string' || typeof s.currency.symbol !== 'string') {
    err('currency.code and currency.symbol are required');
  }
  if (s.currency.locale !== undefined && typeof s.currency.locale !== 'string') {
    err('currency.locale must be a string');
  }
  if (!isObj(s.resources)) err('resources is required');
  if (typeof s.resources.customSelection !== 'boolean') err('resources.customSelection must be a boolean');
  for (const key of ['ram']) {
    const r = s.resources[key];
    if (!isObj(r)) err(`resources.${key} is required`);
    if (!nonNegNum(r.min) || !nonNegNum(r.max) || !nonNegNum(r.step) || r.step <= 0) {
      err(`resources.${key}.min/max/step must be numbers with step > 0`);
    }
    if (r.min > r.max) err(`resources.${key}.min must not exceed max`);
    if (!nonNegNum(r.pricePerExtraStep)) err(`resources.${key}.pricePerExtraStep must be a number >= 0`);
    if (typeof r.label !== 'string' || typeof r.unit !== 'string') {
      err(`resources.${key}.label/unit are required`);
    }
  }
  if (typeof s.billingPeriod !== 'string' || !s.billingPeriod) err('billingPeriod is required');
  if (!isObj(s.maintenance)) err('maintenance is required');
  if (typeof s.maintenance.enabled !== 'boolean') {
    err('maintenance.enabled must be a boolean');
  }
  if (!isObj(s.nickname)) err('nickname is required');
  if (!nonNegInt(s.nickname.min) || !nonNegInt(s.nickname.max) || s.nickname.min < 1 || s.nickname.max < s.nickname.min) {
    err('nickname.min/max must be positive integers with max >= min');
  }
  if (s.nickname.max > 63) err('nickname.max must not exceed 63 (DNS label limit)');
  if (typeof s.nickname.label !== 'string') err('nickname.label is required');
  if (isObj(s.subdomain)) {
    if (typeof s.subdomain.label !== 'string') err('subdomain.label must be a string');
    if (!nonNegInt(s.subdomain.max) || s.subdomain.max < 1 || s.subdomain.max > 63) err('subdomain.max must be an integer between 1 and 63');
  }
  if (isObj(s.terms)) {
    if (typeof s.terms.url !== 'string' || !s.terms.url) err('terms.url is required when terms is set');
    if (typeof s.terms.label !== 'string') err('terms.label must be a string');
  }
  if (isObj(s.payment)) {
    if (typeof s.payment.enabled !== 'boolean') err('payment.enabled must be a boolean');
    if (typeof s.payment.url !== 'string' || !s.payment.url) err('payment.url is required when payment is set');
    if (s.payment.amountInMinorUnits !== undefined && typeof s.payment.amountInMinorUnits !== 'boolean') {
      err('payment.amountInMinorUnits must be a boolean');
    }
  }
  if (!isObj(s.configurator)) err('configurator is required');
  if (typeof s.configurator.title !== 'string') err('configurator.title is required');
  return s;
}

function validatePlans(p) {
  const err = (m) => { throw new Error(`plans.json: ${m}`); };
  if (!isObj(p) || !Array.isArray(p.plans)) err('must contain a "plans" array');
  const ids = new Set();
  for (const plan of p.plans) {
    if (!isObj(plan)) err('each plan must be an object');
    if (typeof plan.id !== 'string' || !plan.id) err('each plan needs a non-empty id');
    if (ids.has(plan.id)) err(`duplicate plan id "${plan.id}"`);
    ids.add(plan.id);
    if (typeof plan.name !== 'string') err(`plan "${plan.id}" needs a name`);
    if (!nonNegNum(plan.price)) err(`plan "${plan.id}" price must be >= 0`);
    if (typeof plan.available !== 'boolean') err(`plan "${plan.id}" needs a boolean "available"`);
    if (!isObj(plan.resources) || !nonNegNum(plan.resources.ram)) {
      err(`plan "${plan.id}" needs numeric resources.ram`);
    }
    if (!isObj(plan.limits) || !nonNegNum(plan.limits.ram)) {
      err(`plan "${plan.id}" needs numeric limits.ram`);
    }
    if (plan.limits.ram < plan.resources.ram) {
      err(`plan "${plan.id}" limits must be >= included resources`);
    }
  }
  return p;
}

function validateAddons(a) {
  const err = (m) => { throw new Error(`addons.json: ${m}`); };
  if (!isObj(a) || !Array.isArray(a.addons)) err('must contain an "addons" array');
  const ids = new Set();
  for (const addon of a.addons) {
    if (!isObj(addon)) err('each addon must be an object');
    if (typeof addon.id !== 'string' || !addon.id) err('each addon needs a non-empty id');
    if (ids.has(addon.id)) err(`duplicate addon id "${addon.id}"`);
    ids.add(addon.id);
    if (typeof addon.name !== 'string') err(`addon "${addon.id}" needs a name`);
    if (!nonNegNum(addon.price)) err(`addon "${addon.id}" price must be >= 0`);
    if (typeof addon.available !== 'boolean') err(`addon "${addon.id}" needs a boolean "available"`);
  }
  return a;
}

function validateDomains(d) {
  const err = (m) => { throw new Error(`domains.json: ${m}`); };
  if (!isObj(d) || !Array.isArray(d.presets)) err('must contain a "presets" array');
  if (typeof d.primaryFreeDomainId !== 'string') err('primaryFreeDomainId is required');
  const ids = new Set();
  for (const preset of d.presets) {
    if (!isObj(preset)) err('each preset must be an object');
    if (typeof preset.id !== 'string' || !preset.id) err('each preset needs a non-empty id');
    if (ids.has(preset.id)) err(`duplicate domain preset id "${preset.id}"`);
    ids.add(preset.id);
    if (typeof preset.baseDomain !== 'string' || !preset.baseDomain) err(`preset "${preset.id}" needs baseDomain`);
    if (preset.tier !== 'free' && preset.tier !== 'paid') err(`preset "${preset.id}" tier must be "free" or "paid"`);
    if (!nonNegNum(preset.price)) err(`preset "${preset.id}" price must be >= 0`);
    if (preset.tier === 'free' && preset.price !== 0) err(`free preset "${preset.id}" must have price 0`);
    if (typeof preset.available !== 'boolean') err(`preset "${preset.id}" needs a boolean "available"`);
  }
  const primary = d.presets.find((p) => p.id === d.primaryFreeDomainId);
  if (!primary) err(`primaryFreeDomainId "${d.primaryFreeDomainId}" does not match any preset`);
  if (primary.tier !== 'free') err(`primaryFreeDomainId "${d.primaryFreeDomainId}" must reference a free preset`);
  if (!isObj(d.custom)) err('custom is required');
  if (typeof d.custom.enabled !== 'boolean') err('custom.enabled must be a boolean');
  if (!nonNegNum(d.custom.price)) err('custom.price must be >= 0');
  if (typeof d.custom.available !== 'boolean') err('custom.available must be a boolean');
  return d;
}

function validateVersions(v) {
  const err = (m) => { throw new Error(`versions.json: ${m}`); };
  if (!isObj(v) || !Array.isArray(v.minecraft)) err('must contain a "minecraft" array');
  if (!Array.isArray(v.cores)) err('must contain a "cores" array');
  const vIds = new Set();
  for (const ver of v.minecraft) {
    if (!isObj(ver) || typeof ver.id !== 'string' || !ver.id) err('each version needs a non-empty id');
    if (vIds.has(ver.id)) err(`duplicate minecraft version "${ver.id}"`);
    vIds.add(ver.id);
    if (typeof ver.available !== 'boolean') err(`version "${ver.id}" needs a boolean "available"`);
  }
  const cIds = new Set();
  for (const core of v.cores) {
    if (!isObj(core) || typeof core.id !== 'string' || !core.id) err('each core needs a non-empty id');
    if (cIds.has(core.id)) err(`duplicate core id "${core.id}"`);
    cIds.add(core.id);
    if (typeof core.name !== 'string') err(`core "${core.id}" needs a name`);
    if (typeof core.available !== 'boolean') err(`core "${core.id}" needs a boolean "available"`);
    if (!Array.isArray(core.versions)) err(`core "${core.id}" needs a versions array`);
    const coreVersions = new Set();
    for (const vid of core.versions) {
      if (!vIds.has(vid)) err(`core "${core.id}" references unknown version "${vid}"`);
      if (coreVersions.has(vid)) err(`core "${core.id}" lists version "${vid}" more than once`);
      coreVersions.add(vid);
    }
  }
  return v;
}

// Cross-file checks: plan resources must stay inside the global resource bounds.
function crossValidate(settings, plans) {
  const err = (m) => { throw new Error(`plans.json: ${m}`); };
  for (const plan of plans.plans) {
    for (const key of ['ram']) {
      const g = settings.resources[key];
      const inc = plan.resources[key];
      const lim = plan.limits[key];
      if (inc < g.min) err(`plan "${plan.id}" includes ${key} below the global minimum (${g.min})`);
      if (inc > g.max) err(`plan "${plan.id}" includes ${key} above the global maximum (${g.max})`);
      if (lim < inc) err(`plan "${plan.id}" ${key} limit must be >= included resources`);
      if (lim > g.max) err(`plan "${plan.id}" ${key} limit exceeds the global maximum (${g.max})`);
    }
  }
}

async function loadCatalog() {
  const results = await Promise.allSettled([
    fetchJson(configUrl(CONFIG_FILES.settings)),
    fetchJson(configUrl(CONFIG_FILES.plans)),
    fetchJson(configUrl(CONFIG_FILES.addons)),
    fetchJson(configUrl(CONFIG_FILES.domains)),
    fetchJson(configUrl(CONFIG_FILES.versions))
  ]);

  const errors = [];
  const pick = (i) => {
    const r = results[i];
    if (r.status === 'rejected') {
      errors.push(r.reason instanceof Error ? r.reason.message : String(r.reason));
      return null;
    }
    return r.value;
  };

  let settings = pick(0);
  let plans = pick(1);
  let addons = pick(2);
  let domains = pick(3);
  let versions = pick(4);

  // Only attempt structural validation if every file loaded; otherwise surface load errors first.
  if (errors.length === 0) {
    try { settings = validateSettings(settings); } catch (e) { errors.push(e.message); }
    try { plans = validatePlans(plans); } catch (e) { errors.push(e.message); }
    try { addons = validateAddons(addons); } catch (e) { errors.push(e.message); }
    try { domains = validateDomains(domains); } catch (e) { errors.push(e.message); }
    try { versions = validateVersions(versions); } catch (e) { errors.push(e.message); }
  }
  if (errors.length === 0) {
    try { crossValidate(settings, plans); } catch (e) { errors.push(e.message); }
  }

  return { settings, plans, addons, domains, versions, errors };
}

// ---- Lookup helpers (operate on the catalog object; results are memoized) ----
const indexCache = new WeakMap();
function memoized(key, build) {
  return (c) => {
    if (!c || typeof c !== 'object') return {};
    let entry = indexCache.get(c);
    if (!entry) { entry = {}; indexCache.set(c, entry); }
    if (!entry[key]) entry[key] = build(c);
    return entry[key];
  };
}

const catalog = {
  plansById: memoized('plansById', (c) => Object.fromEntries(c.plans.plans.map((p) => [p.id, p]))),
  coresById: memoized('coresById', (c) => Object.fromEntries(c.versions.cores.map((s) => [s.id, s]))),
  versionsById: memoized('versionsById', (c) => Object.fromEntries(c.versions.minecraft.map((v) => [v.id, v]))),
  addonsById: memoized('addonsById', (c) => Object.fromEntries(c.addons.addons.map((a) => [a.id, a]))),
  domainPresetsById: memoized('domainPresetsById', (c) => Object.fromEntries(c.domains.presets.map((d) => [d.id, d]))),
  primaryFreeDomain: (c) => c.domains.presets.find((d) => d.id === c.domains.primaryFreeDomainId) || null
};

export { loadCatalog, catalog };
