import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  encodeConfiguration,
  decodeConfiguration,
  extractEncoded
} from '../assets/js/core/codec.js';
import {
  validateNickname,
  validateSubdomain,
  validateConfiguration
} from '../assets/js/core/validation.js';
import { computePriceBreakdown } from '../assets/js/core/pricing.js';
import { buildPaymentUrl } from '../assets/js/core/format.js';

const settings = {
  hostingName: 'LANVEX Hosting',
  currency: { code: 'EUR', symbol: '€', locale: 'en-US' },
  billingPeriod: 'month',
  resources: {
    customSelection: true,
    ram: { label: 'RAM', unit: 'GB', min: 2, max: 32, step: 1, pricePerExtraStep: 10 }
  },
  nickname: { label: 'Minecraft nickname', min: 3, max: 16 },
  subdomain: { label: 'Server subdomain', max: 63 },
  terms: { url: 'https://example.com/tos', label: 'I agree' },
  payment: {
    enabled: true,
    provider: 'Revolut',
    url: 'https://revolut.me/lanvex_studios',
    currency: 'EUR',
    amountInMinorUnits: true,
    note: 'LANVEX server request',
    message: 'Pay only after the admin approved your configuration.'
  },
  configurator: { title: 'Configure', subtitle: '' },
  maintenance: { enabled: false }
};

const plans = {
  plans: [
    { id: 'starter', name: 'Starter', description: '', price: 100, available: true, resources: { ram: 4 }, limits: { ram: 8 } },
    { id: 'premium', name: 'Premium', description: '', price: 300, available: false, resources: { ram: 16 }, limits: { ram: 32 } }
  ]
};

const addons = {
  addons: [{ id: 'backup', name: 'Backups', description: '', price: 20, available: true }]
};

const domains = {
  primaryFreeDomainId: 'free',
  presets: [
    { id: 'free', name: 'Free', description: '', baseDomain: 'lanvex.ru', tier: 'free', price: 0, available: true }
  ],
  custom: { enabled: true, name: 'Custom', description: '', price: 50, available: true }
};

const versions = {
  minecraft: [{ id: '1.21.11', label: '1.21.11', available: true }],
  cores: [{ id: 'paper', name: 'Paper', description: '', available: true, versions: ['1.21.11'] }]
};

const catalogData = { settings, plans, addons, domains, versions };

function validPayload() {
  return {
    schema_version: 1,
    nickname: 'Steve',
    subdomain: 'steve',
    plan: 'starter',
    core: 'paper',
    minecraft_version: '1.21.11',
    resources: { ram: 4 },
    domain: { kind: 'preset', id: 'free' },
    addons: ['backup'],
    tos_accepted: true
  };
}

test('codec: round-trips a payload through base64url', () => {
  const payload = validPayload();
  const encoded = encodeConfiguration(payload);
  assert.match(encoded, /^[A-Za-z0-9_-]+$/);
  const dec = decodeConfiguration(encoded);
  assert.equal(dec.ok, true);
  assert.deepEqual(dec.payload, payload);
});

test('codec: rejects invalid characters and oversized input', () => {
  assert.equal(decodeConfiguration('abc/def').ok, false);
  assert.equal(decodeConfiguration('a'.repeat(5000)).ok, false);
  assert.equal(decodeConfiguration('').ok, false);
});

test('codec: extracts the c= fragment from hashes and full URLs', () => {
  assert.equal(extractEncoded('#c=abc123'), 'abc123');
  assert.equal(extractEncoded('https://host/repo/admin.html#c=abc123'), 'abc123');
  assert.equal(extractEncoded('#nope'), '');
});

test('nickname: uses settings min/max and is independent of the subdomain', () => {
  assert.equal(validateNickname('Steve', settings).valid, true);
  assert.equal(validateNickname('  Steve  ', settings).value, 'Steve');
  assert.equal(validateNickname('ReCasted_', settings).valid, true);
  assert.equal(validateNickname('_bad', settings).valid, true);
  assert.equal(validateNickname('ab', settings).valid, false);
  assert.equal(validateNickname('bad-name', settings).valid, false);
  assert.equal(validateNickname('toolongnickname', { ...settings, nickname: { min: 3, max: 6 } }).valid, false);
});

test('validation: underscore nickname is valid with an explicit subdomain', () => {
  const payload = { ...validPayload(), nickname: 'ReCasted_', subdomain: 'my-server' };
  const res = validateConfiguration(payload, catalogData);
  assert.equal(res.status, 'valid');
  assert.equal(res.normalized.nickname, 'ReCasted_');
  assert.equal(res.normalized.subdomain, 'my-server');
});

test('validation: legacy payload without subdomain is invalid when nickname is not DNS-safe', () => {
  const payload = { ...validPayload(), nickname: 'ReCasted_' };
  delete payload.subdomain;
  const res = validateConfiguration(payload, catalogData);
  assert.equal(res.status, 'invalid');
});

test('subdomain: accepts any valid DNS label and rejects invalid names', () => {
  assert.equal(validateSubdomain('my-server', settings).valid, true);
  assert.equal(validateSubdomain('  My-Server  ', settings).value, 'my-server');
  assert.equal(validateSubdomain('Server01', settings).value, 'server01');
  assert.equal(validateSubdomain('', settings).valid, false);
  assert.equal(validateSubdomain('-bad', settings).valid, false);
  assert.equal(validateSubdomain('bad-', settings).valid, false);
  assert.equal(validateSubdomain('bad_name', settings).valid, false);
  assert.equal(validateSubdomain('a'.repeat(64), settings).valid, false);
});

test('validation: a valid payload validates, trims nickname and keeps subdomain', () => {
  const payload = { ...validPayload(), nickname: '  Steve  ' };
  const res = validateConfiguration(payload, catalogData);
  assert.equal(res.status, 'valid');
  assert.equal(res.normalized.nickname, 'Steve');
  assert.equal(res.normalized.subdomain, 'steve');
  assert.equal(res.normalized.tos_accepted, true);
});

test('validation: legacy payload without subdomain derives it from nickname', () => {
  const payload = validPayload();
  delete payload.subdomain;
  delete payload.tos_accepted;
  const res = validateConfiguration(payload, catalogData);
  assert.equal(res.status, 'valid');
  assert.equal(res.normalized.subdomain, 'steve');
  assert.equal(res.normalized.tos_accepted, false);
});

test('validation: invalid subdomain is rejected', () => {
  const payload = { ...validPayload(), subdomain: 'bad_name!' };
  const res = validateConfiguration(payload, catalogData);
  assert.equal(res.status, 'invalid');
});

test('validation: unavailable plan is reported as outdated', () => {
  const payload = { ...validPayload(), plan: 'premium', resources: { ram: 16 } };
  const res = validateConfiguration(payload, catalogData);
  assert.equal(res.status, 'outdated');
});

test('validation: out-of-range resources are invalid', () => {
  const payload = { ...validPayload(), resources: { ram: 99 } };
  const res = validateConfiguration(payload, catalogData);
  assert.equal(res.status, 'invalid');
});

test('validation: legacy storage field is tolerated and ignored', () => {
  const payload = { ...validPayload(), resources: { ram: 4, storage: 20 } };
  const res = validateConfiguration(payload, catalogData);
  assert.equal(res.status, 'valid');
  assert.deepEqual(res.normalized.resources, { ram: 4 });
});

test('validation: unknown fields are rejected', () => {
  const payload = { ...validPayload(), injected: true };
  const res = validateConfiguration(payload, catalogData);
  assert.equal(res.status, 'invalid');
});

test('pricing: totals plan + extra resources + addons', () => {
  const normalized = {
    schema_version: 1,
    nickname: 'Steve',
    subdomain: 'steve',
    plan: 'starter',
    core: 'paper',
    minecraft_version: '1.21.11',
    resources: { ram: 6 },
    domain: { kind: 'preset', id: 'free' },
    addons: ['backup'],
    tos_accepted: true
  };
  const breakdown = computePriceBreakdown(normalized, catalogData);
  // 100 base + 2 extra RAM steps * 10 + 20 addon = 140
  assert.equal(breakdown.total, 140);
});

test('fractional RAM steps: validation and pricing support decimal values', () => {
  const fracSettings = {
    ...settings,
    resources: {
      customSelection: true,
      ram: { label: 'RAM', unit: 'GB', min: 1, max: 20, step: 0.5, pricePerExtraStep: 1.5 }
    }
  };
  const fracCatalog = { ...catalogData, settings: fracSettings };

  const valid = validateConfiguration({ ...validPayload(), resources: { ram: 4.5 } }, fracCatalog);
  assert.equal(valid.status, 'valid');

  const invalid = validateConfiguration({ ...validPayload(), resources: { ram: 4.3 } }, fracCatalog);
  assert.equal(invalid.status, 'invalid');

  const normalized = { ...validPayload(), resources: { ram: 5 } };
  const breakdown = computePriceBreakdown(normalized, fracCatalog);
  // 100 base + 2 steps * 1.5 + 20 addon = 123
  assert.equal(breakdown.total, 123);
});

test('payment: builds a Revolut link with amount (minor units) and note', () => {
  const url = buildPaymentUrl(settings, 7, 'Steve — Starter');
  assert.ok(url.startsWith('https://revolut.me/lanvex_studios?'));
  const params = new URL(url).searchParams;
  assert.equal(params.get('currency'), 'EUR');
  assert.equal(params.get('amount'), '700');
  assert.equal(params.get('note'), 'LANVEX server request — Steve — Starter');
});

test('payment: supports major-unit amounts when amountInMinorUnits is false', () => {
  const major = { ...settings, payment: { ...settings.payment, amountInMinorUnits: false } };
  const url = buildPaymentUrl(major, 7.5, 'x');
  assert.equal(new URL(url).searchParams.get('amount'), '7.5');
});

test('payment: returns null when disabled', () => {
  const disabled = { ...settings, payment: { ...settings.payment, enabled: false } };
  assert.equal(buildPaymentUrl(disabled, 7, 'x'), null);
});
