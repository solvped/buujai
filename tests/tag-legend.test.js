import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: { compile() { throw new Error('templates not needed'); } },
});
const tagLegend = loader.load('util/tag-legend');

describe('044 tag legend slice colours', () => {
  test('tag slices keep exact stored colours, synthetic slices carry palette roles', () => {
    const rows = [
      { tagId: 1, name: 'orange', color: '#f26422', expenseMinor: 5000, incomeMinor: 0, transactionCount: 1 },
      { tagId: 2, name: 'grey', color: '#9aa1ac', expenseMinor: 4000, incomeMinor: 0, transactionCount: 1 },
      { tagId: 3, name: 'shared-a', color: '#112233', expenseMinor: 3000, incomeMinor: 0, transactionCount: 1 },
      { tagId: 4, name: 'shared-b', color: '#112233', expenseMinor: 2000, incomeMinor: 0, transactionCount: 1 },
      { tagId: 5, name: 'legacy', color: null, expenseMinor: 1000, incomeMinor: 0, transactionCount: 1 },
    ];
    const untagged = { expenseMinor: 500, incomeMinor: 0, transactionCount: 2 };
    const legend = tagLegend.buildLegend(rows, untagged, { series: 'expense', currency: 'CAD' });

    const tagSlices = legend.slices.filter((slice) => slice.meta.kind === 'tag');
    expect(tagSlices.map((slice) => slice.label)).toEqual(['orange', 'grey', 'shared-a', 'shared-b']);
    expect(tagSlices.map((slice) => slice.color)).toEqual([
      '#f26422',
      '#9aa1ac',
      '#112233',
      '#112233',
    ]);
    expect(tagSlices.every((slice) => slice.role === undefined)).toBe(true);
    expect(tagSlices.map((slice) => slice.meta.tagId)).toEqual([1, 2, 3, 4]);

    const others = legend.slices.find((slice) => slice.label === 'Others');
    expect(others).toMatchObject({
      label: 'Others',
      color: '#d1d5db',
      role: 'other',
      meta: { kind: 'others' },
    });
    const untaggedSlice = legend.slices.find((slice) => slice.label === 'Untagged');
    expect(untaggedSlice).toMatchObject({
      label: 'Untagged',
      color: '#9aa1ac',
      role: 'untagged',
      meta: { kind: 'untagged' },
    });
  });

  test('legacy null tag colour falls back to #9aa1ac on legend rows and slices', () => {
    const rows = [
      { tagId: 1, name: 'legacy', color: null, expenseMinor: 5000, incomeMinor: 0, transactionCount: 1 },
      { tagId: 2, name: 'shared-a', color: '#112233', expenseMinor: 4000, incomeMinor: 0, transactionCount: 1 },
      { tagId: 3, name: 'shared-b', color: '#112233', expenseMinor: 3000, incomeMinor: 0, transactionCount: 1 },
      { tagId: 4, name: 'orange', color: '#f26422', expenseMinor: 2000, incomeMinor: 0, transactionCount: 1 },
      { tagId: 5, name: 'grey', color: '#9aa1ac', expenseMinor: 1000, incomeMinor: 0, transactionCount: 1 },
    ];
    const legend = tagLegend.buildLegend(rows, null, { series: 'expense', currency: 'CAD' });

    expect(legend.tags.find((tag) => tag.tagId === 1).color).toBe('#9aa1ac');
    const tagSlices = legend.slices.filter((slice) => slice.meta.kind === 'tag');
    expect(tagSlices.map((slice) => slice.label)).toEqual(['legacy', 'shared-a', 'shared-b', 'orange']);
    expect(tagSlices.map((slice) => slice.color)).toEqual([
      '#9aa1ac',
      '#112233',
      '#112233',
      '#f26422',
    ]);
  });
});
