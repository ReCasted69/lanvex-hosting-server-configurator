// validation.js — validates configuration payloads and user inputs against the catalog.
import { SHARE_SCHEMA_VERSION } from './codec.js';
import { catalog } from './data.js';

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

// Build the nickname regex from the catalog so settings.nickname.min/max are honored.
function nicknameRange(settings) {
  const cfg = (settings && settings.nickname) || {};
  const min = Number.isInteger(cfg.min) && cfg.min > 0 ? cfg.min : 3;
  const max = Number.isInteger(cfg.max) && cfg.max >= min ? cfg.max : 16;
  return { min, max };
}

const DNS_LABEL_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])$/;

function computeDnsLabel(nickname) {
  const label = String(nickname).toLowerCase().replace(/_/g, '-');
  if (label.length > 63) {
    return {
      valid: false,
      label,
      message: 'This nickname is too long to form a valid server address (63 characters maximum).'
    };
  }
  if (!DNS_LABEL_RE.test(label)) {
    return {
      valid: false,
      label,
      message: 'This nickname cannot form a valid server address (it must not start or end with an underscore).'
    };
  }
  return { valid: true, label };
}

function validateNickname(raw, settings) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  const { min, max } = nicknameRange(settings);
  if (!/^[A-Za-z0-9_]+$/.test(value)) {
    return {
      valid: false,
      value,
      message: `Nickname may only contain letters, digits and underscores.`
    };
  }
  if (value.length < min || value.length > max) {
    return {
      valid: false,
      value,
      message: `Nickname must be ${min}–${max} characters long.`
    };
  }
  return { valid: true, value };
}

function validateCustomDomainInput(raw) {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!value) return { valid: false, value, message: 'Enter your base domain, for example example.com.' };
  if (value.length > 253) return { valid: false, value, message: 'Domain is too long.' };
  if (/[^a-z0-9.-]/.test(value)) {
    return { valid: false, value, message: 'Domain may only contain letters, digits, dots and hyphens.' };
  }
  const labels = value.split('.');
  if (labels.length < 2) return { valid: false, value, message: 'Enter a full domain with at least one dot, for example example.com.' };
  for (const label of labels) {
    if (!label) return { valid: false, value, message: 'Domain contains an empty label.' };
    if (label.length > 63) return { valid: false, value, message: 'Each domain label must be 63 characters or fewer.' };
    if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])$/.test(label)) {
      return { valid: false, value, message: `Label "${label}" must start and end with a letter or digit.` };
    }
  }
  if (labels.every((l) => /^\d+$/.test(l))) {
    return { valid: false, value, message: 'IP addresses are not allowed; enter a domain name.' };
  }
  return { valid: true, value };
}

function validateSubdomain(raw, settings) {
  const cfg = (settings && settings.subdomain) || {};
  const max = Number.isInteger(cfg.max) && cfg.max > 0 && cfg.max <= 63 ? cfg.max : 63;
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!value) return { valid: false, value, message: 'Enter a server subdomain.' };
  if (value.length > max) return { valid: false, value, message: `Subdomain must be ${max} characters or fewer.` };
  if (!DNS_LABEL_RE.test(value)) {
    return {
      valid: false,
      value,
      message: 'Subdomain must start and end with a letter or digit and may contain only letters, digits and hyphens.'
    };
  }
  return { valid: true, value };
}

function effectiveResourceRange(plan, settings, key) {
  const g = settings.resources[key];
  const min = plan.resources[key];
  const max = Math.min(plan.limits[key], g.max);
  return { min, max, step: g.step, pricePerExtraStep: g.pricePerExtraStep };
}

function resourceWithinRange(plan, settings, key, value) {
  const range = effectiveResourceRange(plan, settings, key);
  const EPS = 1e-9;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return { valid: false, range };
  if (value < range.min - EPS || value > range.max + EPS) return { valid: false, range };
  const steps = (value - range.min) / range.step;
  if (Math.abs(steps - Math.round(steps)) > 1e-6) return { valid: false, range };
  return { valid: true, range };
}

// Resolves display information for a normalized domain selection.
function resolveDomainInfo(normalized, catalogData) {
  const label = normalized.subdomain || null;
  const primary = catalog.primaryFreeDomain(catalogData);
  if (normalized.domain.kind === 'preset') {
    const preset = catalog.domainPresetsById(catalogData)[normalized.domain.id] || null;
    return {
      kind: 'preset',
      preset,
      hostname: label && preset ? `${label}.${preset.baseDomain}` : null
    };
  }
  return {
    kind: 'custom',
    domain: normalized.domain.domain,
    hostname: label ? `${label}.${normalized.domain.domain}` : null,
    target: label && primary ? `${label}.${primary.baseDomain}` : null,
    primary
  };
}

const ALLOWED_KEYS = new Set([
  'schema_version', 'nickname', 'subdomain', 'plan', 'core', 'minecraft_version', 'resources', 'domain', 'addons', 'tos_accepted'
]);

// Validates a decoded payload against the current catalog.
// Returns { status: 'valid'|'outdated'|'invalid', errors, normalized }.
function validateConfiguration(raw, catalogData) {
  const errors = [];
  const invalid = (field, message) => errors.push({ field, message, level: 'invalid' });
  const outdated = (field, message) => errors.push({ field, message, level: 'outdated' });
  const { settings } = catalogData;

  if (!isObj(raw)) {
    invalid('root', 'Configuration is not a valid object.');
    return { status: 'invalid', errors, normalized: null };
  }

  if (raw.schema_version !== SHARE_SCHEMA_VERSION) {
    if (typeof raw.schema_version === 'number') {
      outdated('schema_version', `Unsupported configuration version ${raw.schema_version}; expected ${SHARE_SCHEMA_VERSION}.`);
    } else {
      invalid('schema_version', 'schema_version is missing or not a number.');
    }
  }

  for (const key of Object.keys(raw)) {
    if (!ALLOWED_KEYS.has(key)) invalid(key, `Unexpected field "${key}" is not part of the configuration schema.`);
  }

  // Shape checks
  let shapeOk = true;
  if (typeof raw.nickname !== 'string') { invalid('nickname', 'nickname must be a string.'); shapeOk = false; }
  if (typeof raw.plan !== 'string') { invalid('plan', 'plan must be a string.'); shapeOk = false; }
  if (typeof raw.core !== 'string') { invalid('core', 'core must be a string.'); shapeOk = false; }
  if (typeof raw.minecraft_version !== 'string') { invalid('minecraft_version', 'minecraft_version must be a string.'); shapeOk = false; }

  let resourcesOk = true;
  if (isObj(raw.resources)) {
    // 'storage' is tolerated (and ignored) so links created before storage was removed still validate.
    const allowed = ['ram', 'storage'];
    for (const key of Object.keys(raw.resources)) {
      if (!allowed.includes(key)) { invalid('resources', `Unexpected resource field "${key}".`); }
    }
    if (typeof raw.resources.ram !== 'number' || !Number.isFinite(raw.resources.ram) || raw.resources.ram < 0) { invalid('resources.ram', 'resources.ram must be a non-negative number.'); resourcesOk = false; }
  } else {
    invalid('resources', 'resources must be an object with ram.'); shapeOk = false; resourcesOk = false;
  }

  if (raw.subdomain !== undefined && typeof raw.subdomain !== 'string') {
    invalid('subdomain', 'subdomain must be a string.'); shapeOk = false;
  }

  if (raw.tos_accepted !== undefined && typeof raw.tos_accepted !== 'boolean') {
    invalid('tos_accepted', 'tos_accepted must be a boolean.'); shapeOk = false;
  }

  let domainOk = true;
  if (isObj(raw.domain)) {
    const allowed = raw.domain.kind === 'custom' ? ['kind', 'domain'] : ['kind', 'id'];
    for (const key of Object.keys(raw.domain)) {
      if (!allowed.includes(key)) invalid('domain', `Unexpected domain field "${key}".`);
    }
    if (raw.domain.kind === 'preset') {
      if (typeof raw.domain.id !== 'string') { invalid('domain', 'A preset domain requires a string id.'); domainOk = false; }
    } else if (raw.domain.kind === 'custom') {
      if (typeof raw.domain.domain !== 'string') { invalid('domain', 'A custom domain requires a string domain.'); domainOk = false; }
    } else {
      invalid('domain', 'domain.kind must be "preset" or "custom".'); domainOk = false;
    }
  } else {
    invalid('domain', 'domain must be an object.'); shapeOk = false; domainOk = false;
  }

  if (Array.isArray(raw.addons)) {
    const seen = new Set();
    for (const a of raw.addons) {
      if (typeof a !== 'string') { invalid('addons', 'Every addon must be a string id.'); }
      else if (seen.has(a)) { invalid('addons', `Duplicate addon "${a}".`); }
      else seen.add(a);
    }
  } else {
    invalid('addons', 'addons must be an array.'); shapeOk = false;
  }

  // Semantic checks against catalog
  let plan = null;
  if (typeof raw.plan === 'string') {
    plan = catalog.plansById(catalogData)[raw.plan];
    if (!plan) outdated('plan', `Plan "${raw.plan}" is not in the current catalog.`);
    else if (!plan.available) outdated('plan', `Plan "${plan.name}" is currently unavailable.`);
  }

  let core = null;
  if (typeof raw.core === 'string') {
    core = catalog.coresById(catalogData)[raw.core];
    if (!core) outdated('core', `Server core "${raw.core}" is not in the current catalog.`);
    else if (!core.available) outdated('core', `Server core "${core.name}" is currently unavailable.`);
  }

  let version = null;
  if (typeof raw.minecraft_version === 'string') {
    version = catalog.versionsById(catalogData)[raw.minecraft_version];
    if (!version) outdated('minecraft_version', `Minecraft version "${raw.minecraft_version}" is not in the current catalog.`);
    else if (!version.available) outdated('minecraft_version', `Minecraft version "${raw.minecraft_version}" is currently unavailable.`);
  }
  if (core && version && version.available && !core.versions.includes(raw.minecraft_version)) {
    invalid('minecraft_version', `Version ${raw.minecraft_version} is not supported by the ${core.name} core.`);
  }

  if (typeof raw.nickname === 'string') {
    const nick = validateNickname(raw.nickname, settings);
    if (!nick.valid) invalid('nickname', nick.message);
  }

  if (typeof raw.subdomain === 'string') {
    const s = validateSubdomain(raw.subdomain, settings);
    if (!s.valid) invalid('subdomain', s.message);
  } else if (raw.subdomain === undefined) {
    // Legacy links without a subdomain still work when the nickname forms a valid DNS label.
    const dns = typeof raw.nickname === 'string' ? computeDnsLabel(raw.nickname) : { valid: false };
    if (!dns.valid) invalid('subdomain', 'subdomain is required.');
  }

  if (plan && plan.available && resourcesOk) {
    const ramCheck = resourceWithinRange(plan, settings, 'ram', raw.resources.ram);
    if (!ramCheck.valid) invalid('resources.ram', `RAM must be between ${ramCheck.range.min} and ${ramCheck.range.max} GB in steps of ${ramCheck.range.step}.`);
  }

  if (domainOk && raw.domain.kind === 'preset') {
    const preset = catalog.domainPresetsById(catalogData)[raw.domain.id];
    if (!preset) outdated('domain', `Domain "${raw.domain.id}" is not in the current catalog.`);
    else if (!preset.available) outdated('domain', `Domain "${preset.name}" is currently unavailable.`);
  } else if (domainOk && raw.domain.kind === 'custom') {
    if (!catalogData.domains.custom.enabled) outdated('domain', 'Custom domains are no longer available.');
    else if (!catalogData.domains.custom.available) outdated('domain', 'Custom domains are currently unavailable.');
    const check = validateCustomDomainInput(raw.domain.domain);
    if (!check.valid) invalid('domain', check.message);
  }

  if (Array.isArray(raw.addons)) {
    const addonsById = catalog.addonsById(catalogData);
    for (const id of raw.addons) {
      if (typeof id !== 'string') continue;
      const addon = addonsById[id];
      if (!addon) outdated('addons', `Addon "${id}" is not in the current catalog.`);
      else if (!addon.available) outdated('addons', `Addon "${addon.name}" is currently unavailable.`);
    }
  }

  const hasInvalid = errors.some((e) => e.level === 'invalid');
  const hasOutdated = errors.some((e) => e.level === 'outdated');
  const status = hasInvalid ? 'invalid' : (hasOutdated ? 'outdated' : 'valid');

  let normalized = null;
  if (shapeOk && resourcesOk && domainOk) {
    const nick = validateNickname(raw.nickname, settings);
    let subdomain = '';
    if (typeof raw.subdomain === 'string') {
      subdomain = validateSubdomain(raw.subdomain, settings).value;
    } else {
      const dns = computeDnsLabel(raw.nickname);
      subdomain = dns.valid ? dns.label : '';
    }
    normalized = {
      schema_version: SHARE_SCHEMA_VERSION,
      nickname: nick.value,
      subdomain,
      plan: raw.plan,
      core: raw.core,
      minecraft_version: raw.minecraft_version,
      resources: { ram: raw.resources.ram },
      domain: raw.domain.kind === 'custom'
        ? { kind: 'custom', domain: validateCustomDomainInput(raw.domain.domain).value }
        : { kind: 'preset', id: raw.domain.id },
      addons: Array.isArray(raw.addons) ? raw.addons.filter((a) => typeof a === 'string') : [],
      tos_accepted: raw.tos_accepted === true
    };
  }

  return { status, errors, normalized };
}

export {
  validateNickname,
  computeDnsLabel,
  validateSubdomain,
  validateCustomDomainInput,
  effectiveResourceRange,
  resourceWithinRange,
  resolveDomainInfo,
  validateConfiguration
};
