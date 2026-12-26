/**
 * Deterministic encrypted-record seeding for the 013 benchmarks.
 *
 * Every payload is encrypted with the real client `crypto.encryptRecord` and
 * the fixture DEK, then bulk-inserted into `encrypted_records` in one SQLite
 * transaction. Seeding time is never part of a measurement.
 */

/**
 * Pick representative plaintext markers that cannot accidentally appear in
 * base64 ciphertext (spaces / punctuation) plus the fixture Secret Key.
 * @param {object} dataset
 * @param {object} fixture
 * @returns {string[]}
 */
export function markersForDataset(dataset, fixture) {
  const markers = [];
  const tx = (dataset.records.transaction || [])[0];
  if (tx && tx.payload && typeof tx.payload.title === 'string') markers.push(tx.payload.title);
  const tag = (dataset.records.tag || [])[0];
  if (tag && tag.payload && typeof tag.payload.name === 'string') markers.push(tag.payload.name);
  const rule = (dataset.records.tag_rule || []).find((r) => /[^A-Za-z0-9+/=]/.test(r.payload.pattern));
  if (rule) markers.push(rule.payload.pattern);
  const redaction = (dataset.records.redaction_rule || []).find((r) => /[^A-Za-z0-9+/=]/.test(r.payload.pattern));
  if (redaction) markers.push(redaction.payload.pattern);
  const batch = (dataset.records.import_batch || [])[0];
  if (batch && batch.payload && typeof batch.payload.filename === 'string') markers.push(batch.payload.filename);
  if (fixture && fixture.secretKey) markers.push(fixture.secretKey);
  return markers.filter((m, i, arr) => typeof m === 'string' && m.length > 0 && arr.indexOf(m) === i);
}

/**
 * Encrypt all dataset records with the real record codec and insert them.
 * @param {{db: import('bun:sqlite').Database, crypto: object, fixture: object, dataset: object, replace?: boolean}} opts
 * @returns {Promise<{recordCount: number, envelopeChars: number, plaintextChars: number, chunkCount: number}>}
 */
export async function seedDataset(opts) {
  const { db, crypto, fixture, dataset } = opts;
  let ownerId = opts.userId;
  if (ownerId === undefined || ownerId === null) {
    const row = db.query('SELECT id FROM users ORDER BY id LIMIT 1').get();
    ownerId = row ? Number(row.id) : null;
  }
  if (ownerId === null) throw new Error('seedDataset: no owner user exists');
  if (opts.replace !== false) db.query('DELETE FROM encrypted_records WHERE user_id = ?').run(ownerId);

  const all = [];
  for (const kind of ['tag', 'tag_rule', 'transaction', 'redaction_rule', 'import_batch']) {
    for (const rec of dataset.records[kind] || []) all.push(rec);
  }

  const rows = [];
  const CHUNK = 500;
  for (let i = 0; i < all.length; i += CHUNK) {
    const slice = all.slice(i, i + CHUNK);
    const envelopes = await Promise.all(
      slice.map(async (rec) => {
        const env = await crypto.encryptRecord(rec.id, rec.payload, fixture.dekKey);
        return { id: rec.id, iv: env.iv, ciphertext: env.ciphertext };
      })
    );
    for (const row of envelopes) rows.push(row);
  }

  const now = '2026-12-01T00:00:00.000Z';
  const insert = db.prepare(
    'INSERT OR REPLACE INTO encrypted_records (user_id, id, iv, ciphertext, updated_at) VALUES (?, ?, ?, ?, ?)'
  );
  const run = db.transaction((list) => {
    for (const row of list) insert.run(ownerId, row.id, row.iv, row.ciphertext, now);
  });
  run(rows);

  let envelopeChars = 0;
  let plaintextChars = 0;
  let chunkCount = 0;
  const plainById = {};
  for (const kind of ['tag', 'tag_rule', 'transaction', 'redaction_rule', 'import_batch']) {
    for (const rec of dataset.records[kind] || []) {
      plainById[rec.id] = rec.kind;
    }
  }
  for (const kind of ['tag', 'tag_rule', 'transaction', 'redaction_rule', 'import_batch']) {
    const list = dataset.records[kind] || [];
    if (kind === 'transaction') chunkCount = list.length;
    for (const rec of list) {
      plaintextChars += JSON.stringify(rec.payload).length;
    }
  }
  for (const row of rows) {
    envelopeChars += row.id.length + row.iv.length + row.ciphertext.length;
  }

  return {
    recordCount: rows.length,
    envelopeChars,
    plaintextChars,
    chunkCount,
    plainById,
  };
}
