import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: { compile() { throw new Error('templates not needed'); } },
});
const pagination = loader.load('util/pagination');

describe('008 pagination utility', () => {
  test('PAGE_SIZE is 50', () => {
    expect(pagination.PAGE_SIZE).toBe(50);
  });

  test('clampOffset clamps empty and out-of-range offsets', () => {
    expect(pagination.clampOffset(0, 50, 100)).toBe(0);
    expect(pagination.clampOffset(50, 50, 50)).toBe(0);
    expect(pagination.clampOffset(51, 50, 50)).toBe(50);
    expect(pagination.clampOffset(120, 50, 100)).toBe(100);
    expect(pagination.clampOffset(120, 50, 50)).toBe(50);
    expect(pagination.clampOffset(120, 50, -10)).toBe(0);
  });

  test('pageModel computes page bounds and button states', () => {
    expect(pagination.pageModel({ total: 60, limit: 50, offset: 0, itemCount: 50 })).toEqual({
      pageStart: 1,
      pageEnd: 50,
      hasPrev: false,
      hasNext: true,
      total: 60,
    });
    expect(pagination.pageModel({ total: 60, limit: 50, offset: 50, itemCount: 10 })).toEqual({
      pageStart: 51,
      pageEnd: 60,
      hasPrev: true,
      hasNext: false,
      total: 60,
    });
    expect(pagination.pageModel({ total: 0, limit: 50, offset: 0, itemCount: 0 })).toEqual({
      pageStart: 0,
      pageEnd: 0,
      hasPrev: false,
      hasNext: false,
      total: 0,
    });
  });

  test('shared pagination partial has the expected ids, text and disabled states', () => {
    const source = fs.readFileSync(path.join(ROOT, 'src/client/templates/partials/pagination.hbs'), 'utf8');
    expect(source).toContain('id="page-prev"');
    expect(source).toContain('id="page-next"');
    expect(source).toContain('{{pageStart}}–{{pageEnd}} of {{total}}');
    expect(source).toMatch(/id="page-prev"[^>]*\{\{#unless hasPrev\}\}disabled\{\{\/unless\}\}/);
    expect(source).toMatch(/id="page-next"[^>]*\{\{#unless hasNext\}\}disabled\{\{\/unless\}\}/);
  });
});
