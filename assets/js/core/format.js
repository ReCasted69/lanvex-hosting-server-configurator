// format.js — price formatting, summaries and admin JSON.
import { catalog } from './data.js';
import { resolveDomainInfo } from './validation.js';

function formatPrice(amount, settings) {
  const locale = settings.currency.locale || 'en-US';
  const nf = new Intl.NumberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  return `${nf.format(amount)}\u00A0${settings.currency.symbol}`;
}

function formatPeriod(settings) {
  return `per ${settings.billingPeriod}`;
}

function formatResource(value, unit) {
  return `${value} ${unit}`;
}

// Builds a human-readable summary from a normalized config + breakdown.
function buildSummaryText(normalized, catalogData, breakdown) {
  const { settings } = catalogData;
  const plansById = catalog.plansById(catalogData);
  const coresById = catalog.coresById(catalogData);
  const addonsById = catalog.addonsById(catalogData);
  const presetsById = catalog.domainPresetsById(catalogData);

  const plan = plansById[normalized.plan];
  const core = coresById[normalized.core];
  const domainInfo = resolveDomainInfo(normalized, catalogData);

  const lines = [];
  lines.push(`${settings.hostingName} — Server request`);
  lines.push('');
  lines.push('Nickname: ' + normalized.nickname);
  lines.push('Subdomain: ' + (normalized.subdomain || '-'));
  lines.push('Plan: ' + (plan ? plan.name : normalized.plan));
  lines.push('Core: ' + (core ? core.name : normalized.core));
  lines.push('Minecraft version: ' + normalized.minecraft_version);
  lines.push(`RAM: ${normalized.resources.ram} ${settings.resources.ram.unit}`);

  if (normalized.domain.kind === 'preset') {
    const preset = presetsById[normalized.domain.id];
    lines.push(`Domain: ${preset ? preset.name : normalized.domain.id} — ${domainInfo.hostname}`);
  } else {
    lines.push(`Domain: custom — ${domainInfo.hostname}`);
    if (domainInfo.target) lines.push(`DNS: CNAME ${domainInfo.hostname} -> ${domainInfo.target}`);
  }

  if (normalized.addons.length) {
    lines.push('Add-ons: ' + normalized.addons.map((id) => {
      const a = addonsById[id];
      return a ? a.name : id;
    }).join(', '));
  } else {
    lines.push('Add-ons: none');
  }

  lines.push('');
  lines.push('Price breakdown:');
  if (breakdown.lines.length === 0) {
    lines.push('  (no chargeable items)');
  } else {
    for (const line of breakdown.lines) {
      lines.push(`  ${line.label}: ${formatPrice(line.amount, settings)}`);
    }
  }
  lines.push(`Total: ${formatPrice(breakdown.total, settings)} ${formatPeriod(settings)}`);

  return lines.join('\n');
}

function buildAdminJson(normalized) {
  return JSON.stringify(normalized, null, 2);
}

// Builds a payment URL from the configured provider template.
// Returns null when payments are disabled or unconfigured.
function buildPaymentUrl(settings, amount, note) {
  const p = settings.payment;
  if (!p || !p.enabled || typeof p.url !== 'string' || !p.url) return null;
  const params = new URLSearchParams();
  if (typeof p.currency === 'string' && p.currency) params.set('currency', p.currency);
  if (typeof amount === 'number' && Number.isFinite(amount)) {
    const value = p.amountInMinorUnits ? Math.round(amount * 100) : Math.round(amount * 100) / 100;
    params.set('amount', String(value));
  }
  const fullNote = [p.note, note].filter(Boolean).join(' — ');
  if (fullNote) params.set('note', fullNote);
  const qs = params.toString();
  if (!qs) return p.url;
  return `${p.url}${p.url.includes('?') ? '&' : '?'}${qs}`;
}

export { formatPrice, formatPeriod, formatResource, buildSummaryText, buildAdminJson, buildPaymentUrl };
