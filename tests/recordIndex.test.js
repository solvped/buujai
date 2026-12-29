import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { createAmdLoader } from './browser/amd.js';

const ROOT = path.resolve(import.meta.dir, '..');
const loader = createAmdLoader({
  jsDir: path.join(ROOT, 'src/client/js'),
  templatesDir: path.join(ROOT, 'src/client/templates'),
  handlebars: null,
});
const indexModule = loader.load('util/record-index');
const records = loader.load('util/records');

const STAMP = '2026-03-01T10:00:00.000Z';
const FP = 'a'.repeat(64);
let idCounter = 1;

function nextId() {
  const id = idCounter++;
  return id.toString(16).padStart(32, '0');
}

function tag(name, over = {}) {
  return { v: 2, kind: 'tag', name, color: '#198754', createdAt: STAMP, ...over };
}

function rule(tagId, over = {}) {
  return {
    v: 2,
    kind: 'tag_rule',
    tagId,
    match: 'contains',
    pattern: 'REWE',
    flags: null,
    caseSensitive: false,
    priority: 100,
    enabled: true,
    createdAt: STAMP,
    updatedAt: STAMP,
    ...over,
  };
}

function tx(over = {}) {
  return {
    v: 2,
    kind: 'transaction',
    occurredOn: '2026-03-01',
    title: 'REWE',
    amountMinor: -1000,
    currency: 'EUR',
    fingerprint: FP,
    source: 'csv',
    comment: '',
    importBatchId: null,
    sourceRow: null,
    tags: [],
    createdAt: STAMP,
    ...over,
  };
}

function redaction(over = {}) {
  return {
    v: 2,
    kind: 'redaction_rule',
    match: 'word',
    pattern: 'John Smith',
    caseSensitive: false,
    flags: null,
    replacement: '***',
    position: 0,
    createdAt: STAMP,
    updatedAt: STAMP,
    ...over,
  };
}

function settings(over = {}) {
  return {
    v: 2,
    kind: 'account_settings',
    currency: 'CAD',
    idleTimeoutMinutes: 30,
    updatedAt: STAMP,
    ...over,
  };
}

function batch(over = {}) {
  return {
    v: 2,
    kind: 'import_batch',
    filename: 'statement.csv',
    byteSize: 120,
    encoding: 'utf-8',
    status: 'committed',
    rowCount: 2,
    importedCount: 2,
    duplicateCount: 0,
    errorCount: 0,
    options: { delimiter: ',' },
    warnings: [],
    createdAt: STAMP,
    committedAt: STAMP,
    ...over,
  };
}

function entry(kind, id, payload) {
  return { id, kind, payload };
}

function record(kind, id, payload) {
  return { id, kind, payload };
}

function cacheMap(list) {
  const out = {};
  for (const item of list) out[item.id] = item;
  return out;
}

function applyModel(model, changes) {
  const next = {};
  for (const id of Object.keys(model)) next[id] = model[id];
  for (const id of changes.deletes || []) delete next[String(id)];
  for (const put of changes.puts || []) {
    const payload = put.payload || put;
    const kind = put.kind || payload.kind;
    next[String(put.id)] = record(kind, String(put.id), payload);
  }
  return next;
}

function validateModel(model) {
  const entries = Object.keys(model).map((id) => ({ id, payload: model[id].payload }));
  return records.validateAll(entries, { version: 2 });
}

function snapshotIndex(index) {
  return {
    tagIds: { ...index.tagIds },
    batchIds: { ...index.batchIds },
    tagNames: { ...index.tagNames },
    redactionPositions: { ...index.redactionPositions },
    tagRefs: { ...index.tagRefs },
    batchRefs: { ...index.batchRefs },
  };
}

function expectCorrupt(fn, message) {
  let caught = null;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).not.toBeNull();
  expect(caught.code).toBe('DATA_CORRUPT');
  expect(caught.message).toBe(message);
}

function baseRecords() {
  const tagA = nextId();
  const tagB = nextId();
  const batch1 = nextId();
  const rule1 = nextId();
  const tx1 = nextId();
  const red1 = nextId();
  const list = [
    entry('tag', tagA, tag('groceries')),
    entry('tag', tagB, tag('travel')),
    entry('import_batch', batch1, batch()),
    entry('tag_rule', rule1, rule(tagA)),
    entry(
      'transaction',
      tx1,
      tx({
        importBatchId: batch1,
        tags: [{ tagId: tagA, source: 'rule', createdAt: STAMP }],
      })
    ),
    entry('redaction_rule', red1, redaction({ position: 0 })),
  ];
  return { tags: { tagA, tagB }, batch1, rule1, tx1, red1, list };
}

describe('util/record-index', () => {
  test('accepts valid puts/updates/deletes across kinds without mutating, then commits', () => {
    const ids = baseRecords();
    const index = indexModule.create(cacheMap(ids.list));
    const before = snapshotIndex(index);

    const newTag = nextId();
    const newRule = nextId();
    const newTx = nextId();
    const changes = {
      puts: [
        entry('tag', newTag, tag('fuel')),
        entry('tag', ids.tags.tagB, tag('holidays')),
        entry('tag_rule', ids.rule1, rule(ids.tags.tagB, { pattern: 'TRAIN' })),
        entry('tag_rule', newRule, rule(newTag, { pattern: 'SHELL' })),
        entry(
          'transaction',
          ids.tx1,
          tx({
            importBatchId: ids.batch1,
            tags: [{ tagId: newTag, source: 'manual', createdAt: STAMP }],
          })
        ),
        entry('transaction', newTx, tx({ tags: [] })),
        entry('redaction_rule', ids.red1, redaction({ position: 2 })),
      ],
      deletes: [],
    };
    expect(indexModule.checkChanges(index, changes)).toBe(true);
    expect(snapshotIndex(index)).toEqual(before);

    indexModule.commit(index, changes);
    const rebuilt = indexModule.create(applyModel(cacheMap(ids.list), changes));
    expect(snapshotIndex(index)).toEqual(snapshotIndex(rebuilt));

    // Subsequent checks see the committed state.
    expect(
      indexModule.checkChanges(index, {
        puts: [entry('tag', nextId(), tag('books'))],
        deletes: [],
      })
    ).toBe(true);

    // Deleting the referenced new tag is rejected until refs are removed too.
    expectCorrupt(
      () => indexModule.checkChanges(index, { puts: [], deletes: [newTag] }),
      'Rule references a missing tag'
    );
    expect(
      indexModule.checkChanges(index, {
        puts: [],
        deletes: [newTag, newRule, newTx, ids.tx1],
      })
    ).toBe(true);
  });

  test('reports the exact check-matrix errors and leaves the index unchanged', () => {
    const ids = baseRecords();
    const index = indexModule.create(cacheMap(ids.list));
    const before = snapshotIndex(index);

    expectCorrupt(
      () => indexModule.checkChanges(index, { puts: [entry('tag', 'not-a-valid-id', tag('x'))], deletes: [] }),
      'Invalid record id'
    );

    const otherTag = nextId();
    expectCorrupt(
      () =>
        indexModule.checkChanges(index, {
          puts: [entry('tag', otherTag, tag('  GROCERIES '))],
          deletes: [],
        }),
      'Duplicate tag name:   GROCERIES '
    );

    const otherRedaction = nextId();
    expectCorrupt(
      () =>
        indexModule.checkChanges(index, {
          puts: [entry('redaction_rule', otherRedaction, redaction({ position: 0 }))],
          deletes: [],
        }),
      'Duplicate redaction rule position'
    );

    const missingTag = nextId();
    expectCorrupt(
      () =>
        indexModule.checkChanges(index, {
          puts: [entry('tag_rule', nextId(), rule(missingTag))],
          deletes: [],
        }),
      'Rule references a missing tag'
    );

    expectCorrupt(
      () =>
        indexModule.checkChanges(index, {
          puts: [
            entry(
              'transaction',
              nextId(),
              tx({ tags: [{ tagId: missingTag, source: 'manual', createdAt: STAMP }] })
            ),
          ],
          deletes: [],
        }),
      'Transaction references a missing tag'
    );

    const missingBatch = nextId();
    expectCorrupt(
      () =>
        indexModule.checkChanges(index, {
          puts: [entry('transaction', nextId(), tx({ importBatchId: missingBatch, tags: [] }))],
          deletes: [],
        }),
      'Transaction references a missing import batch'
    );

    // Self-update of a tag name/redaction position is not a collision.
    expect(
      indexModule.checkChanges(index, {
        puts: [
          entry('tag', ids.tags.tagA, tag('GROCERIES')),
          entry('redaction_rule', ids.red1, redaction({ position: 5 })),
        ],
        deletes: [],
      })
    ).toBe(true);
    // Renaming A to B's name collides.
    expectCorrupt(
      () =>
        indexModule.checkChanges(index, {
          puts: [entry('tag', ids.tags.tagA, tag('travel'))],
          deletes: [],
        }),
      'Duplicate tag name: travel'
    );

    expect(snapshotIndex(index)).toEqual(before);

    // The failed changes never happened: a valid change still works.
    const validTag = nextId();
    expect(
      indexModule.checkChanges(index, {
        puts: [entry('tag', validTag, tag('valid'))],
        deletes: [],
      })
    ).toBe(true);
  });

  test('deletion semantics, delete+put override and duplicate put ids', () => {
    const ids = baseRecords();
    const index = indexModule.create(cacheMap(ids.list));

    // Deleting a referenced tag alone fails.
    expectCorrupt(
      () => indexModule.checkChanges(index, { puts: [], deletes: [ids.tags.tagA] }),
      'Rule references a missing tag'
    );
    // Deleting a referenced batch alone fails.
    expectCorrupt(
      () => indexModule.checkChanges(index, { puts: [], deletes: [ids.batch1] }),
      'Transaction references a missing import batch'
    );
    // Deleting tag + every referencing record in the same batch succeeds.
    expect(
      indexModule.checkChanges(index, { puts: [], deletes: [ids.tags.tagA, ids.rule1, ids.tx1] })
    ).toBe(true);
    // Updating references away in the same batch also succeeds.
    expect(
      indexModule.checkChanges(index, {
        puts: [
          entry('tag_rule', ids.rule1, rule(ids.tags.tagB)),
          entry(
            'transaction',
            ids.tx1,
            tx({
              importBatchId: ids.batch1,
              tags: [{ tagId: ids.tags.tagB, source: 'rule', createdAt: STAMP }],
            })
          ),
        ],
        deletes: [ids.tags.tagA],
      })
    ).toBe(true);

    // Delete + put of the same id: the put wins.
    const replacementTag = nextId();
    expect(
      indexModule.checkChanges(index, {
        puts: [entry('tag', ids.tags.tagA, tag('replacement'))],
        deletes: [ids.tags.tagA],
      })
    ).toBe(true);
    expect(
      indexModule.checkChanges(index, {
        puts: [entry('tag', replacementTag, tag('new-tag'))],
        deletes: [replacementTag],
      })
    ).toBe(true);

    // Duplicate put ids use the last payload.
    const dupId = nextId();
    const lastTag = tag('last-wins');
    const changes = {
      puts: [entry('tag', dupId, tag('first')), entry('tag', dupId, lastTag)],
      deletes: [],
    };
    expect(indexModule.checkChanges(index, changes)).toBe(true);
    indexModule.commit(index, changes);
    expect(index.tagNames['last-wins']).toBe(dupId);
    expect(index.tagNames.first).toBeUndefined();
    expect(validateModel(applyModel(cacheMap(ids.list), changes))).toBe(true);
  });

  test('deterministic differential test matches records.validateAll for 250+ operations', () => {
    // 32-bit mulberry32 for a deterministic pseudo-random operation sequence.
    let state = 0x01401401;
    function rnd() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    function pick(list) {
      return list[Math.floor(rnd() * list.length)];
    }

    let model = {};
    const allIds = [];
    function addRecord(kind, payload, forcedId) {
      const id = forcedId || nextId();
      model[id] = record(kind, id, payload);
      allIds.push(id);
      return id;
    }
    const tag1 = addRecord('tag', tag('alpha'));
    const tag2 = addRecord('tag', tag('beta'));
    const batch1 = addRecord('import_batch', batch());
    const rule1 = addRecord('tag_rule', rule(tag1, { pattern: 'ALPHA' }));
    const tx1 = addRecord(
      'transaction',
      tx({ importBatchId: batch1, tags: [{ tagId: tag1, source: 'rule', createdAt: STAMP }] })
    );
    const red1 = addRecord('redaction_rule', redaction({ position: 0 }));

    const index = indexModule.create(model);
    const kinds = ['tag', 'tag_rule', 'transaction', 'redaction_rule', 'import_batch'];

    for (let op = 0; op < 250; op++) {
      const existingTags = allIds.filter((id) => model[id] && model[id].kind === 'tag');
      const existingBatches = allIds.filter((id) => model[id] && model[id].kind === 'import_batch');
      const existingRules = allIds.filter((id) => model[id] && model[id].kind === 'tag_rule');
      const existingTx = allIds.filter((id) => model[id] && model[id].kind === 'transaction');
      const existingRed = allIds.filter((id) => model[id] && model[id].kind === 'redaction_rule');

      const mode = Math.floor(rnd() * 14);
      let changes = { puts: [], deletes: [] };

      if (mode === 0) {
        changes.puts.push(entry('tag', nextId(), tag('tag-' + op)));
      } else if (mode === 1) {
        changes.puts.push(entry('import_batch', nextId(), batch({ filename: 'f' + op + '.csv' })));
      } else if (mode === 2 && existingTags.length) {
        const tagId = pick(existingTags);
        if (rnd() < 0.5) {
          changes.puts.push(
            entry(
              'tag_rule',
              nextId(),
              rule(tagId, { pattern: 'P' + op, priority: 100 + op })
            )
          );
        } else {
          changes.puts.push(
            entry(
              'tag_rule',
              nextId(),
              rule(nextId(), { pattern: 'P' + op, priority: 100 + op })
            )
          );
        }
      } else if (mode === 3) {
        const tagId = existingTags.length ? pick(existingTags) : nextId();
        const batchId = existingBatches.length && rnd() < 0.7 ? pick(existingBatches) : null;
        const useMissingTag = rnd() < 0.2;
        changes.puts.push(
          entry(
            'transaction',
            nextId(),
            tx({
              title: 'T' + op,
              importBatchId: batchId,
              tags: [
                {
                  tagId: useMissingTag ? nextId() : tagId,
                  source: 'manual',
                  createdAt: STAMP,
                },
              ],
            })
          )
        );
      } else if (mode === 4) {
        const positions = existingRed.length
          ? existingRed.map((id) => model[id].payload.position)
          : [];
        const nextPos = positions.length ? Math.max(...positions) + 1 : 0;
        const duplicate = existingRed.length && rnd() < 0.25;
        changes.puts.push(
          entry(
            'redaction_rule',
            nextId(),
            redaction({ pattern: 'W' + op, position: duplicate ? positions[0] : nextPos })
          )
        );
      } else if (mode === 5 && existingTags.length) {
        // Valid or colliding update of a tag name.
        const id = pick(existingTags);
        const other = existingTags.length > 1 && rnd() < 0.25 ? pick(existingTags) : null;
        const name = other && other !== id && rnd() < 0.5
          ? model[other].payload.name.toUpperCase()
          : 'renamed-' + op;
        changes.puts.push(entry('tag', id, tag(name, { color: '#123456' })));
      } else if (mode === 6 && existingRules.length) {
        const id = pick(existingRules);
        const tagId = rnd() < 0.2 ? nextId() : pick(existingTags);
        changes.puts.push(entry('tag_rule', id, rule(tagId, { pattern: 'U' + op })));
      } else if (mode === 7 && existingTx.length) {
        const id = pick(existingTx);
        const tagId = rnd() < 0.2 ? nextId() : pick(existingTags);
        const batchId =
          rnd() < 0.2
            ? nextId()
            : existingBatches.length && rnd() < 0.7
              ? pick(existingBatches)
              : null;
        changes.puts.push(
          entry(
            'transaction',
            id,
            tx({
              title: 'Updated ' + op,
              importBatchId: batchId,
              tags: [{ tagId, source: 'manual', createdAt: STAMP }],
            })
          )
        );
      } else if (mode === 8 && existingRed.length) {
        const id = pick(existingRed);
        const pos = rnd() < 0.25 && existingRed.length > 1 ? model[pick(existingRed)].payload.position : op + 100;
        changes.puts.push(entry('redaction_rule', id, redaction({ position: pos })));
      } else if (mode === 9) {
        // Valid delete of an unreferenced record (or one with cleanup).
        const candidates = allIds.filter((id) => model[id]);
        if (candidates.length) {
          const id = pick(candidates);
          const kind = model[id].kind;
          if (kind === 'tag') {
            const refs = allIds.filter(
              (other) =>
                model[other] &&
                ((model[other].kind === 'tag_rule' && model[other].payload.tagId === id) ||
                  (model[other].kind === 'transaction' &&
                    (model[other].payload.tags || []).some((a) => a.tagId === id)))
            );
            if (refs.length === 0) changes.deletes.push(id);
            else if (rnd() < 0.5) {
              changes.deletes.push(id);
              changes.deletes.push(...refs);
            }
          } else if (kind === 'import_batch') {
            const refs = allIds.filter(
              (other) =>
                model[other] &&
                model[other].kind === 'transaction' &&
                model[other].payload.importBatchId === id
            );
            if (refs.length === 0) changes.deletes.push(id);
            else if (rnd() < 0.5) {
              changes.deletes.push(id);
              changes.deletes.push(...refs);
            }
          } else {
            changes.deletes.push(id);
          }
        }
      } else if (mode === 10) {
        // Invalid id put.
        changes.puts.push(entry('tag', 'bad-id-' + op, tag('bad')));
      } else if (mode === 11) {
        // Mixed delete + put (possibly same id) and duplicate puts.
        const dup = nextId();
        const live = allIds.filter((id) => model[id]);
        if (live.length) changes.deletes.push(pick(live));
        changes.puts.push(entry('tag', dup, tag('dup-first-' + op)));
        changes.puts.push(entry('tag', dup, tag('dup-last-' + op)));
        if (existingTags.length) {
          const id = pick(existingTags);
          changes.puts.push(entry('tag', id, tag('updated-' + op)));
          if (rnd() < 0.3) changes.deletes.push(id);
        }
      } else if (mode === 12) {
        // Batch move a tag and update/delete its references atomically.
        if (existingTags.length) {
          const fromId = pick(existingTags);
          if (existingTags.length > 1) {
            const toId = pick(existingTags.filter((id) => id !== fromId));
            for (const id of existingRules) {
              if (model[id].payload.tagId === fromId) {
                changes.puts.push(entry('tag_rule', id, rule(toId, { pattern: 'M' + op })));
              }
            }
            for (const id of existingTx) {
              if ((model[id].payload.tags || []).some((a) => a.tagId === fromId)) {
                changes.puts.push(
                  entry(
                    'transaction',
                    id,
                    tx({
                      ...model[id].payload,
                      tags: [{ tagId: toId, source: 'rule', createdAt: STAMP }],
                    })
                  )
                );
              }
            }
            changes.deletes.push(fromId);
          }
        }
      } else if (mode === 13) {
        const id = nextId();
        const kind = pick(kinds);
        if (kind === 'tag') changes.puts.push(entry('tag', id, tag('extra-' + op)));
        else if (kind === 'import_batch') changes.puts.push(entry('import_batch', id, batch()));
        else if (kind === 'tag_rule' && existingTags.length) {
          changes.puts.push(entry('tag_rule', id, rule(pick(existingTags))));
        } else if (kind === 'transaction' && existingTags.length) {
          changes.puts.push(
            entry(
              'transaction',
              id,
              tx({ tags: [{ tagId: pick(existingTags), source: 'manual', createdAt: STAMP }] })
            )
          );
        } else if (kind === 'redaction_rule') {
          changes.puts.push(
            entry('redaction_rule', id, redaction({ position: op + 500 }))
          );
        }
      }

      const beforeSnapshot = snapshotIndex(index);
      const beforeModel = { ...model };
      let checkError = null;
      try {
        indexModule.checkChanges(index, changes);
      } catch (err) {
        checkError = err;
      }
      const expectedModel = applyModel(model, changes);
      let validateError = null;
      try {
        validateModel(expectedModel);
      } catch (err) {
        validateError = err;
      }

      if (checkError) {
        expect(validateError).not.toBeNull();
        expect(checkError.code).toBe('DATA_CORRUPT');
        expect(validateError.code).toBe('DATA_CORRUPT');
        expect(checkError.message).toMatch(
          /^(Invalid record id|Duplicate tag name: .+|Duplicate redaction rule position|Rule references a missing tag|Transaction references a missing tag|Transaction references a missing import batch)$/
        );
        // Failed checks never mutate the index or the model.
        expect(snapshotIndex(index)).toEqual(beforeSnapshot);
        model = beforeModel;
        continue;
      }

      expect(validateError).toBeNull();
      indexModule.commit(index, changes);
      model = expectedModel;
      // Track records so future operations can pick them.
      for (const put of changes.puts) {
        const id = String(put.id);
        if (model[id] && !allIds.includes(id)) allIds.push(id);
      }
      // Some operations update/delete model entries; drop dangling ids lazily.
      const rebuilt = indexModule.create(model);
      expect(snapshotIndex(index)).toEqual(snapshotIndex(rebuilt));
    }

    // Sanity: the base operations covered all five kinds.
    expect(tag1 && tag2 && batch1 && rule1 && tx1 && red1).toBeTruthy();
  });


  test('enforces at most one account_settings record equivalently to validateAll', () => {
    const firstId = nextId();
    const secondId = nextId();
    const index = indexModule.create(cacheMap([entry('account_settings', firstId, settings())]));
    expect(indexModule.checkChanges(index, { puts: [], deletes: [] })).toBe(true);

    const addSecond = { puts: [entry('account_settings', secondId, settings({ currency: 'EUR' }))], deletes: [] };
    expectCorrupt(
      () => indexModule.checkChanges(index, addSecond),
      'Multiple account settings records'
    );
    let validateCaught = null;
    try {
      validateModel(applyModel(cacheMap([record('account_settings', firstId, settings())]), addSecond));
    } catch (err) {
      validateCaught = err;
    }
    expect(validateCaught).not.toBeNull();
    expect(validateCaught.code).toBe('DATA_CORRUPT');
    expect(validateCaught.message).toBe('Multiple account settings records');

    // Updating the existing id is allowed.
    const update = {
      puts: [entry('account_settings', firstId, settings({ currency: 'JPY', idleTimeoutMinutes: null }))],
      deletes: [],
    };
    expect(indexModule.checkChanges(index, update)).toBe(true);
    indexModule.commit(index, update);
    const model = applyModel(cacheMap([record('account_settings', firstId, settings())]), update);
    expect(validateModel(model)).toBe(true);

    // Deleting it is allowed; replacing it in one batch (delete + put) stays valid.
    expect(indexModule.checkChanges(index, { puts: [], deletes: [firstId] })).toBe(true);
    const replace = {
      puts: [entry('account_settings', secondId, settings())],
      deletes: [firstId],
    };
    expect(indexModule.checkChanges(index, replace)).toBe(true);
    indexModule.commit(index, replace);
    expect(snapshotIndex(index)).toEqual(snapshotIndex(indexModule.create(applyModel(model, replace))));
    expect(validateModel(applyModel(model, replace))).toBe(true);
  });

  test('existing records.validateAll remains exported and behaves unchanged', () => {
    expect(typeof records.validateAll).toBe('function');
    expect(() => records.validateAll([{ id: nextId(), payload: tag('x') }])).not.toThrow();
    expect(() => records.validateAll([{ id: 'bad', payload: tag('x') }])).toThrow(
      /Invalid record id/
    );
  });
});
