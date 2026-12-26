// codec.js — Base64URL encode/decode of the share payload, plus URL building.
const SHARE_SCHEMA_VERSION = 1;
const MAX_FRAGMENT_LENGTH = 4096;
const PREFIX = 'c=';

function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(str) {
  let s = str.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4 !== 0) s += '=';
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function encodeConfiguration(payload) {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  return bytesToBase64Url(bytes);
}

// Returns { ok, payload, error }
function decodeConfiguration(encoded) {
  if (typeof encoded !== 'string' || encoded.length === 0) {
    return { ok: false, error: 'The configuration link is empty.' };
  }
  if (encoded.length > MAX_FRAGMENT_LENGTH) {
    return { ok: false, error: 'The configuration link is too long to be valid.' };
  }
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) {
    return { ok: false, error: 'The configuration link contains invalid characters.' };
  }
  let json;
  try {
    const bytes = base64UrlToBytes(encoded);
    json = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (e) {
    return { ok: false, error: 'The configuration link could not be decoded.' };
  }
  let payload;
  try {
    payload = JSON.parse(json);
  } catch (e) {
    return { ok: false, error: 'The configuration link does not contain valid JSON.' };
  }
  return { ok: true, payload };
}

// Extracts the "c=..." value from a raw hash or a full URL string.
function extractEncoded(input) {
  if (!input) return '';
  let s = String(input);
  if (s.startsWith('#')) s = s.slice(1);
  else {
    // Full URL support for pasted links (e.g. https://host/path/admin.html#c=abc).
    const hashIndex = s.indexOf('#');
    if (hashIndex !== -1) s = s.slice(hashIndex + 1);
  }
  if (s.startsWith(PREFIX)) return s.slice(PREFIX.length);
  return '';
}

function currentBaseUrl() {
  // Path to the directory that contains the current document.
  const url = new URL('./', window.location.href);
  return url.href;
}

function buildConfiguratorShareUrl(payload) {
  const base = currentBaseUrl();
  return `${base}#${PREFIX}${encodeConfiguration(payload)}`;
}

function buildAdminUrl(payload) {
  const base = currentBaseUrl();
  return `${base}admin.html#${PREFIX}${encodeConfiguration(payload)}`;
}

export {
  SHARE_SCHEMA_VERSION,
  encodeConfiguration,
  decodeConfiguration,
  extractEncoded,
  buildConfiguratorShareUrl,
  buildAdminUrl
};
