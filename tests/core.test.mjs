import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  encodeConfiguration,
  decodeConfiguration,
  extractEncoded
} from '../assets/js/core/codec.js';
import {
  validateNickname,
  validateConfiguration
} from '../assets/js/core/validation.js';
import { computePriceBreakdown } from '../assets/js/core/pricing.js';

const settings = {
  hostingName: 'LANVEX Hosting',
  currency: { code: 'RUB', symbol: '₽', locale: 'en-US' },
  billingPeriod: 'month',
  resources: {
    customSelection: true,
    ram: { label: 'RAM', unit: 'GB', min: 2, max: 32, step: 1, pricePerExtraStep: 10 },
    storage: { label: 'Storage', unit: 'GB', min: 20, max: 200, step: 10, pricePerExtraStep: 5 }
  },
  nickname: { label: 'Minecraft nickname', min: 3, max: 16 },
  configurator: { title: 'Configure', subtitle: '' },
  maintenance: { enabled: false }
};

const plans = {
  plans: [
    { id: 'starter', name: 'Starter', description: '', price: 100, available: true, resources: { ram: 4, storage: 20 }, limits: { ram: 8, storage: 40 } },
    { id: 'premium', name: 'Premium', description: '', price: 300, available: false, resources: { ram: 16, storage: 80 }, limits: { ram: 32, storage: 160 } }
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
    plan: 'starter',
    core: 'paper',
    minecraft_version: '1.21.11',
    resources: { ram: 4, storage: 20 },
    domain: { kind: 'preset', id: 'free' },
    addons: ['backup']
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

test('nickname: uses settings min/max and validates the DNS label', () => {
  assert.equal(validateNickname('Steve', settings).valid, true);
  assert.equal(validateNickname('  Steve  ', settings).value, 'Steve');
  assert.equal(validateNickname('ab', settings).valid, false);
  assert.equal(validateNickname('_bad', settings).valid, false);
  assert.equal(validateNickname('toolongnickname', { ...settings, nickname: { min: 3, max: 6 } }).valid, false);
});

test('validation: a valid payload validates and trims the nickname', () => {
  const payload = { ...validPayload(), nickname: '  Steve  ' };
  const res = validateConfiguration(payload, catalogData);
  assert.equal(res.status, 'valid');
  assert.equal(res.normalized.nickname, 'Steve');
});

test('validation: unavailable plan is reported as outdated', () => {
  const payload = { ...validPayload(), plan: 'premium', resources: { ram: 16, storage: 80 } };
  const res = validateConfiguration(payload, catalogData);
  assert.equal(res.status, 'outdated');
});

test('validation: out-of-range resources are invalid', () => {
  const payload = { ...validPayload(), resources: { ram: 99, storage: 20 } };
  const res = validateConfiguration(payload, catalogData);
  assert.equal(res.status, 'invalid');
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
    plan: 'starter',
    core: 'paper',
    minecraft_version: '1.21.11',
    resources: { ram: 6, storage: 20 },
    domain: { kind: 'preset', id: 'free' },
    addons: ['backup']
  };
  const breakdown = computePriceBreakdown(normalized, catalogData);
  // 100 base + 2 extra RAM steps * 10 + 20 addon = 140
  assert.equal(breakdown.total, 140);
});
