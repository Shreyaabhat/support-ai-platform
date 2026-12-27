import { describe, expect, it } from 'vitest';
import {
  detectFileType,
  fixFileNameEncoding,
  sanitizeFileName,
} from '../../src/utils/fileType.js';

const bytes = (...values: number[]) => Buffer.from(values);

const png = Buffer.concat([bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), bytes(0, 0, 0, 13)]);
const jpeg = bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10);
const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n');
const text = Buffer.from('Steps to reproduce:\n1. Open the app\n');

describe('detectFileType', () => {
  it('recognises a PNG by its signature', () => {
    expect(detectFileType(png)).toMatchObject({ kind: 'png', mime: 'image/png', extension: 'png' });
  });

  it('recognises a JPEG by its signature', () => {
    expect(detectFileType(jpeg)).toMatchObject({ kind: 'jpeg', mime: 'image/jpeg', extension: 'jpg' });
  });

  it('recognises a PDF by its header', () => {
    expect(detectFileType(pdf)).toMatchObject({ kind: 'pdf', mime: 'application/pdf', extension: 'pdf' });
  });

  it('recognises plain ASCII text', () => {
    expect(detectFileType(text)).toMatchObject({ kind: 'text', mime: 'text/plain', extension: 'txt' });
  });

  it('recognises UTF-8 text in other scripts', () => {
    const hindi = Buffer.from('\u0938\u092e\u0938\u094d\u092f\u093e: \u0910\u092a \u0916\u0941\u0932 \u0928\u0939\u0940\u0902 \u0930\u0939\u093e\n', 'utf8');
    expect(detectFileType(hindi)?.kind).toBe('text');
  });

  it('treats HTML as plain text, which is safe because files are only ever served as downloads', () => {
    expect(detectFileType(Buffer.from('<html><script>alert(1)</script></html>'))?.kind).toBe('text');
  });

  const rejected: Array<[string, Buffer]> = [
    ['an empty file', Buffer.alloc(0)],
    ['a Windows executable', bytes(0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00)],
    ['a Linux executable', bytes(0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00)],
    ['bytes that are not valid text', bytes(0xff, 0xfe, 0x41, 0x80)],
    ['a truncated PNG signature', bytes(0x89, 0x50, 0x4e)],
  ];

  it.each(rejected)('rejects %s', (_label, buffer) => {
    expect(detectFileType(buffer)).toBeNull();
  });

  it('lists the extensions each kind may use', () => {
    expect(detectFileType(png)?.allowedExtensions).toEqual(['.png']);
    expect(detectFileType(jpeg)?.allowedExtensions).toEqual(['.jpg', '.jpeg']);
    expect(detectFileType(pdf)?.allowedExtensions).toEqual(['.pdf']);
    expect(detectFileType(text)?.allowedExtensions).toEqual(['.txt', '.log']);
  });
});

describe('sanitizeFileName', () => {
  const cases: Array<[string, string, string]> = [
    ['a normal name', 'report.pdf', 'report.pdf'],
    ['a path with forward slashes', '../../etc/passwd', 'passwd'],
    ['a Windows path', 'C:\\Users\\me\\scan.png', 'scan.png'],
    ['control characters', 'bad\u0000name\n.txt', 'badname.txt'],
    ['a leading dot', '.hidden.txt', 'hidden.txt'],
    ['only dots', '..', 'file'],
    ['an empty name', '', 'file'],
    ['only spaces', '   ', 'file'],
    ['surrounding spaces', '  a.txt  ', 'a.txt'],
    ['characters Windows rejects', 'a<b>:c"d|e?f*.txt', 'a_b__c_d_e_f_.txt'],
    ['accented letters', 'r\u00e9sum\u00e9.pdf', 'r\u00e9sum\u00e9.pdf'],
    ['a decomposed accent', 'cafe\u0301.txt', 'caf\u00e9.txt'],
  ];

  it.each(cases)('handles %s', (_label, input, expected) => {
    expect(sanitizeFileName(input)).toBe(expected);
  });

  it('shortens very long names but keeps the extension', () => {
    const result = sanitizeFileName(`${'x'.repeat(300)}.pdf`);
    expect(result.length).toBeLessThanOrEqual(100);
    expect(result.endsWith('.pdf')).toBe(true);
  });
});

describe('fixFileNameEncoding', () => {
  it('leaves plain ASCII names unchanged', () => {
    expect(fixFileNameEncoding('report.pdf')).toBe('report.pdf');
  });

  it('repairs UTF-8 bytes that were read as Latin-1', () => {
    const garbled = Buffer.from('caf\u00e9.pdf', 'utf8').toString('latin1');
    expect(garbled).not.toBe('caf\u00e9.pdf');
    expect(fixFileNameEncoding(garbled)).toBe('caf\u00e9.pdf');
  });

  it('leaves a name that is already correct Unicode alone', () => {
    expect(fixFileNameEncoding('\u0930\u093f.pdf')).toBe('\u0930\u093f.pdf');
  });

  it('leaves a genuine Latin-1 name alone when repairing would corrupt it', () => {
    expect(fixFileNameEncoding('caf\u00e9.pdf')).toBe('caf\u00e9.pdf');
  });
});