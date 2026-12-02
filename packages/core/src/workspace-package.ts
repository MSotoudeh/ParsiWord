import JSZip from 'jszip';
import { validateInkCollection, type InkRecord } from './ink-model';
import { normalizeSettings, isExportSettings } from './document-validation';
import type { ExportSettings } from './document-model';
export type PortableDocument = { markdown: string; settings: ExportSettings; ink?: InkRecord[] };
const MAXIMUM = 32 * 1024 * 1024;
const AAD = new TextEncoder().encode('ParsiWord encrypted workspace v1');
async function checksum(bytes: Uint8Array) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
function validate(documents: unknown): PortableDocument[] {
  if (!Array.isArray(documents) || !documents.length || documents.length > 200) throw new Error('PACKAGE_INVALID');
  return documents.map(value => {
    if (!value || typeof value.markdown !== 'string' || value.markdown.length > 2000004 || !isExportSettings(value.settings)) throw new Error('PACKAGE_INVALID');
    if (value.ink !== undefined && (!Array.isArray(value.ink) || value.ink.length > 100)) throw new Error('PACKAGE_INVALID');
    const ink = value.ink ? validateInkCollection(value.ink) : undefined;
    // Native recovery files belong to this installation and are not in the ZIP.
    ink?.forEach(record => { delete record.nativePending; });
    return { markdown: value.markdown, settings: normalizeSettings(value.settings), ...(ink ? { ink } : {}) };
  });
}
function b64(bytes: Uint8Array) {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 8192) binary += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return btoa(binary);
}
function unb64(value: unknown, maximum: number) {
  if (typeof value !== 'string' || value.length > Math.ceil(maximum / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw new Error('PACKAGE_INVALID');
  const bytes = Uint8Array.from(atob(value), char => char.charCodeAt(0));
  if (bytes.length > maximum) throw new Error('PACKAGE_INVALID');
  return bytes;
}
async function key(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (password.length < 8 || password.length > 1024) throw new Error('PASSWORD_REQUIRED');
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function exportWorkspace(documents: PortableDocument[], password?: string): Promise<Uint8Array<ArrayBuffer>> {
  const zip = new JSZip();
  const normalized = validate(documents);
  let size = 0;
  const hashes: Record<string, string> = {};
  const paths: string[] = [];
  for (const [index, doc] of normalized.entries()) {
    const path = `documents/${index}.json`, json = JSON.stringify(doc);
    const data = new TextEncoder().encode(json);
    size += data.length;
    if (size > MAXIMUM) throw new Error('PACKAGE_TOO_LARGE');
    zip.file(path, data); paths.push(path); hashes[path] = await checksum(data);
  }
  zip.file('manifest.json', JSON.stringify({ format: 'ParsiWord workspace', version: 1, documents: paths, sha256: hashes }));
  const bytes = (await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } })).slice();
  if (bytes.length > MAXIMUM) throw new Error('PACKAGE_TOO_LARGE');
  if (!password) return bytes;
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, await key(password, salt), bytes));
  return new TextEncoder().encode(JSON.stringify({ format: 'ParsiWord encrypted workspace', version: 1, algorithm: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iterations: 600000, salt: b64(salt), iv: b64(iv), ciphertext: b64(ciphertext) }));
}
async function extract(file: JSZip.JSZipObject, maximum: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let size = 0;
    const stream = (file as JSZip.JSZipObject & { internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array> }).internalStream('uint8array');
    stream.on('data', chunk => {
      size += chunk.length;
      if (size > maximum) { stream.pause(); reject(new Error('PACKAGE_TOO_LARGE')); return; }
      chunks.push(chunk);
    }).on('error', reject).on('end', () => {
      const bytes = new Uint8Array(size); let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
      resolve(bytes);
    }).resume();
  });
}
export async function importWorkspace(input: Uint8Array, password?: string): Promise<PortableDocument[]> {
  if (input.length > MAXIMUM * 1.5 || !input.length) throw new Error('PACKAGE_TOO_LARGE');
  let bytes = input.slice();
  if (bytes[0] === 123) {
    if (!password) throw new Error('PASSWORD_REQUIRED');
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    if (data.format !== 'ParsiWord encrypted workspace' || data.version !== 1 || data.algorithm !== 'AES-256-GCM' || data.kdf !== 'PBKDF2-SHA256' || data.iterations !== 600000) throw new Error('PACKAGE_INVALID');
    const salt = unb64(data.salt, 16), iv = unb64(data.iv, 12), ciphertext = unb64(data.ciphertext, MAXIMUM + 16);
    if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 16) throw new Error('PACKAGE_INVALID');
    try { bytes = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: AAD }, await key(password, salt), ciphertext)); }
    catch { throw new Error('PASSWORD_OR_DATA_INVALID'); }
  }
  if (bytes.length > MAXIMUM) throw new Error('PACKAGE_TOO_LARGE');
  const zip = await JSZip.loadAsync(bytes);
  const entries = Object.values(zip.files);
  if (entries.length > 402 || entries.some(entry => {
    const original = (entry as JSZip.JSZipObject & { unsafeOriginalName?: string }).unsafeOriginalName ?? entry.name;
    return original.startsWith('/') || original.includes('\\') || original.split('/').includes('..') || !/^(manifest\.json|documents\/(\d+\.json)?)$/.test(original);
  })) throw new Error('PACKAGE_INVALID');
  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) throw new Error('PACKAGE_INVALID');
  const decode = (data: Uint8Array) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  const manifest = decode(await extract(manifestFile, 32768));
  if (manifest.format !== 'ParsiWord workspace' || manifest.version !== 1 || !Array.isArray(manifest.documents) || !manifest.documents.length || manifest.documents.length > 200 || new Set(manifest.documents).size !== manifest.documents.length) throw new Error('PACKAGE_INVALID');
  if (!manifest.sha256 || typeof manifest.sha256 !== 'object' || Array.isArray(manifest.sha256)) throw new Error('PACKAGE_INVALID');
  let total = 0;
  const documents: unknown[] = [];
  for (const name of manifest.documents) {
    if (typeof name !== 'string' || !/^documents\/\d+\.json$/.test(name)) throw new Error('PACKAGE_INVALID');
    const file = zip.file(name);
    if (!file) throw new Error('PACKAGE_INVALID');
    const data = await extract(file, MAXIMUM - total);
    if (typeof manifest.sha256[name] !== 'string' || !/^[a-f0-9]{64}$/.test(manifest.sha256[name]) || await checksum(data) !== manifest.sha256[name]) throw new Error('PACKAGE_INTEGRITY');
    total += data.length;
    if (total > MAXIMUM) throw new Error('PACKAGE_TOO_LARGE');
    documents.push(decode(data));
  }
  return validate(documents);
}
