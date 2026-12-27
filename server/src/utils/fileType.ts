import path from 'node:path';

export type FileKind = 'png' | 'jpeg' | 'pdf' | 'text';

export interface DetectedFile {
  kind: FileKind;
  mime: string;
  // The extension of the stored file. We choose it, the uploader does not.
  extension: string;
  // The extensions an uploader may legitimately use for this kind of file.
  allowedExtensions: readonly string[];
}

const FILE_TYPES: Record<FileKind, DetectedFile> = {
  png: { kind: 'png', mime: 'image/png', extension: 'png', allowedExtensions: ['.png'] },
  jpeg: { kind: 'jpeg', mime: 'image/jpeg', extension: 'jpg', allowedExtensions: ['.jpg', '.jpeg'] },
  pdf: { kind: 'pdf', mime: 'application/pdf', extension: 'pdf', allowedExtensions: ['.pdf'] },
  text: { kind: 'text', mime: 'text/plain', extension: 'txt', allowedExtensions: ['.txt', '.log'] },
};

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

function startsWith(buffer: Buffer, signature: number[]): boolean {
  return buffer.length >= signature.length && signature.every((byte, i) => buffer[i] === byte);
}

// Plain text has no signature, so we require valid UTF-8 with no NUL bytes.
function isPlainText(buffer: Buffer): boolean {
  if (buffer.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return true;
  } catch {
    return false;
  }
}

// Decides what a file really is from its first bytes. Returns null for anything not allowed.
// This checks the type, not that the file is a perfectly formed image or PDF.
export function detectFileType(buffer: Buffer): DetectedFile | null {
  if (buffer.length === 0) return null;
  if (startsWith(buffer, PNG_SIGNATURE)) return FILE_TYPES.png;
  if (startsWith(buffer, JPEG_SIGNATURE)) return FILE_TYPES.jpeg;
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return FILE_TYPES.pdf;
  if (isPlainText(buffer)) return FILE_TYPES.text;
  return null;
}

// Browsers send file names as UTF-8, but multipart parsers often read them as Latin-1,
// which turns "café" into "cafÃ©". This repairs that, and leaves correct names alone.
export function fixFileNameEncoding(name: string): string {
  // A character above U+00FF cannot come from the Latin-1 mix-up, so the name is already correct.
  if ([...name].some((ch) => (ch.codePointAt(0) ?? 0) > 0xff)) return name;
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.includes('\uFFFD') ? name : decoded;
}

const MAX_NAME_LENGTH = 100;

// Makes an uploaded file name safe to store and to show. It is never used as a path.
export function sanitizeFileName(raw: string): string {
  // Keep only the last path segment, in case the client sent a full path.
  const lastSegment = raw.slice(0, 1000).split(/[\\/]/).pop() ?? '';

  const cleaned = [...lastSegment.normalize('NFC')]
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code > 31 && code !== 127; // drop control characters
    })
    .join('')
    .replace(/[<>:"|?*]/g, '_')
    .trim()
    .replace(/^\.+/, ''); // no hidden files, and ".." becomes empty

  if (!cleaned) return 'file';
  if (cleaned.length <= MAX_NAME_LENGTH) return cleaned;

  // Too long: shorten the name but keep the extension.
  const ext = path.extname(cleaned);
  const stem = cleaned.slice(0, cleaned.length - ext.length);
  return stem.slice(0, Math.max(MAX_NAME_LENGTH - ext.length, 1)) + ext;
}