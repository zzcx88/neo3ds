import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Seam A (red): module equivalence vs C# behavior. Each test below must fail
// until the corresponding conv/ module lands.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
// ROM zips are git-excluded: skip ROM-dependent tests when absent (CI).
// Gate on the files actually opened below (kof98h.zip + parent kof98.zip),
// so a merged set (parent only) skips instead of failing with ENOENT.
const HAS_ROMS = (() => { try { readFileSync(join(ROOT, 'roms/kof98h.zip')); readFileSync(join(ROOT, 'roms/kof98.zip')); return true; } catch { return false; } })();
if (!HAS_ROMS) console.log('SKIP rom-dependent tests (need roms/kof98h.zip + roms/kof98.zip)');
let fail = 0;
let skipped = 0;
const t = async (name, fn, needsRoms = false) => {
  if (needsRoms && !HAS_ROMS) { skipped++; console.log(`SKIP ${name}`); return; }
  try { await fn(); console.log(`PASS ${name}`); }
  catch (e) { fail++; console.log(`FAIL ${name} — ${String(e.message || e).slice(0, 120)}`); }
};

// GameDb: kof98h lookup + title + cart
await t('gamedb/find-kof98h', async () => {
  const { GameDb } = await import('./gamedb.js');
  const db = await GameDb.load(join(ROOT, 'converter/assets/neogeo_games.json'));
  const g = db.find('kof98h');
  if (!g || g.cart !== 'rom' || g.parent !== 'kof98') throw new Error('bad record');
  if (db.title(g) !== "The King of Fighters '98 - The Slugfest") throw new Error('bad title: ' + db.title(g));
  if (db.unsupported(g) !== null) throw new Error('kof98h should be supported');
});

// Crc32(romname) -> UniqueId/TitleId (CiaBuilder.cs:87-100)
await t('job/title-id', async () => {
  const { titleId } = await import('./job.js');
  if (titleId('kof98h') !== '000400000C9DF700') throw new Error('got ' + titleId('kof98h'));
});

// #339: the blocked row needs the exact chips and parent romset, so pickGame
// returns the detail of the same candidate that produced code/problem.
const fakeRomSet = (detail) => ({ open: async () => ({ missingDetail: () => detail }) });

await t('job/pickGame-missing-chips-and-parent', async () => {
  const { GameDb } = await import('./gamedb.js');
  const { pickGame } = await import('./job.js');
  const db = await GameDb.load(join(ROOT, 'converter/assets/neogeo_games.json'));
  const got = await pickGame(db, fakeRomSet({ missing: ['242-m1.m1', '242-p1.p1'], mismatch: [] }),
    [{ name: 'kof98h.zip' }], 'kof98h');
  if (got.game !== null || got.code !== 'missing') throw new Error('verdict: ' + JSON.stringify(got));
  if (JSON.stringify(got.missing) !== '["242-m1.m1","242-p1.p1"]') throw new Error('missing: ' + JSON.stringify(got.missing));
  if (got.mismatch.length !== 0 || got.versionMismatch !== false) throw new Error('version: ' + JSON.stringify(got));
  if (got.parent !== 'kof98') throw new Error('parent: ' + got.parent);
});

await t('job/pickGame-version-mismatch-wins', async () => {
  const { GameDb } = await import('./gamedb.js');
  const { pickGame } = await import('./job.js');
  const db = await GameDb.load(join(ROOT, 'converter/assets/neogeo_games.json'));
  const got = await pickGame(db, fakeRomSet({ missing: ['242-p1.p1'], mismatch: ['242-pn1.p1'] }),
    [{ name: 'kof98h.zip' }], 'kof98h');
  if (got.code !== 'crc-mismatch' || got.versionMismatch !== true) throw new Error('verdict: ' + JSON.stringify(got));
  if (JSON.stringify(got.mismatch) !== '["242-pn1.p1"]') throw new Error('mismatch: ' + JSON.stringify(got.mismatch));
  if (got.parent !== 'kof98') throw new Error('parent: ' + got.parent);
});

await t('job/pickGame-success-has-no-detail', async () => {
  const { GameDb } = await import('./gamedb.js');
  const { pickGame } = await import('./job.js');
  const db = await GameDb.load(join(ROOT, 'converter/assets/neogeo_games.json'));
  const got = await pickGame(db, fakeRomSet({ missing: [], mismatch: [] }), [{ name: 'nam1975.zip' }], 'nam1975');
  if (!got.game || got.game.name !== 'nam1975') throw new Error('not ready: ' + JSON.stringify(got));
  if (got.missing.length !== 0 || got.mismatch.length !== 0 || got.parent !== null || got.versionMismatch !== false)
    throw new Error('detail: ' + JSON.stringify(got));
});

await t('job/pickGame-detail-follows-the-recorded-candidate', async () => {
  const { GameDb } = await import('./gamedb.js');
  const { pickGame } = await import('./job.js');
  const db = await GameDb.load(join(ROOT, 'converter/assets/neogeo_games.json'));
  let calls = 0;
  const set = { open: async () => {
    calls += 1;
    return { missingDetail: () => (calls === 1
      ? { missing: ['exact-chip.bin'], mismatch: [] }
      : { missing: ['clone-chip.bin'], mismatch: [] }) };
  } };
  const got = await pickGame(db, set, [{ name: '2020bb.zip' }], '2020bb');
  if (got.code !== 'missing') throw new Error('verdict: ' + JSON.stringify(got));
  if (JSON.stringify(got.missing) !== '["exact-chip.bin"]')
    throw new Error('last candidate overwrote the detail: ' + JSON.stringify(got.missing));
});

// #443: open behaves like RomSet — any listed zip it cannot index fails the
// whole candidate (shared parent zips included), and only that candidate fails.
const realRomSetLike = ({ corrupt = [], detail = () => ({ missing: [], mismatch: [] }) } = {}) => ({
  open: async (zips) => {
    const bad = zips.find((z) => corrupt.includes(z.name));
    if (bad) throw Object.assign(new Error(`${bad.name}: not a zip archive`), { code: 'zip-corrupt' });
    return { missingDetail: detail };
  },
});

await t('job/pickGame-corrupt-exact-shared-zip-stays-zip-corrupt', async () => {
  const { GameDb } = await import('./gamedb.js');
  const { pickGame } = await import('./job.js');
  const db = await GameDb.load(join(ROOT, 'converter/assets/neogeo_games.json'));
  // The clone's zipsFor still includes the corrupt parent zip, so every
  // candidate reads it and fails; the verdict stays on the exact candidate.
  const got = await pickGame(db, realRomSetLike({ corrupt: ['2020bb.zip'] }),
    [{ name: '2020bb.zip' }, { name: '2020bbh.zip' }], '2020bb');
  if (got.game !== null || got.code !== 'zip-corrupt')
    throw new Error('verdict: ' + JSON.stringify(got));
});

await t('job/pickGame-candidate-specific-failure-keeps-search', async () => {
  const { GameDb } = await import('./gamedb.js');
  const { pickGame } = await import('./job.js');
  const db = await GameDb.load(join(ROOT, 'converter/assets/neogeo_games.json'));
  const detail = (g) => (g.name === '2020bbh'
    ? { missing: [], mismatch: [] }
    : { missing: ['exact-chip.bin'], mismatch: [] });
  const got = await pickGame(db, realRomSetLike({ corrupt: ['2020bba.zip'], detail }),
    [{ name: '2020bb.zip' }, { name: '2020bba.zip' }, { name: '2020bbh.zip' }], '2020bb');
  if (!got.game || got.game.name !== '2020bbh')
    throw new Error('second clone not picked: ' + JSON.stringify(got));
});

await t('job/pickGame-first-verdict-survives-later-corrupt-clone', async () => {
  const { GameDb } = await import('./gamedb.js');
  const { pickGame } = await import('./job.js');
  const db = await GameDb.load(join(ROOT, 'converter/assets/neogeo_games.json'));
  const got = await pickGame(db,
    realRomSetLike({ corrupt: ['bstarsh.zip'], detail: () => ({ missing: ['exact-chip.bin'], mismatch: [] }) }),
    [{ name: 'bstars.zip' }, { name: 'bstarsh.zip' }], 'bstars');
  if (got.game !== null || got.code !== 'missing')
    throw new Error('verdict overwritten: ' + JSON.stringify(got));
  if (JSON.stringify(got.missing) !== '["exact-chip.bin"]')
    throw new Error('detail overwritten: ' + JSON.stringify(got));
});

await t('job/pickGame-corrupt-exact-and-missing-clone-keeps-zip-corrupt', async () => {
  const { GameDb } = await import('./gamedb.js');
  const { pickGame } = await import('./job.js');
  const db = await GameDb.load(join(ROOT, 'converter/assets/neogeo_games.json'));
  const RomSetCls = { open: async (zips) => {
    if (!zips.some((z) => z.name === 'bstarsh.zip'))
      throw Object.assign(new Error('bstars.zip: not a zip archive'), { code: 'zip-corrupt' });
    return { missingDetail: () => ({ missing: ['clone-chip.bin'], mismatch: [] }) };
  } };
  const got = await pickGame(db, RomSetCls,
    [{ name: 'bstars.zip' }, { name: 'bstarsh.zip' }], 'bstars');
  if (got.game !== null || got.code !== 'zip-corrupt')
    throw new Error('verdict overwritten: ' + JSON.stringify(got));
});

await t('job/pickGame-all-candidates-corrupt', async () => {
  const { GameDb } = await import('./gamedb.js');
  const { pickGame } = await import('./job.js');
  const db = await GameDb.load(join(ROOT, 'converter/assets/neogeo_games.json'));
  const RomSetCls = { open: async () => {
    throw Object.assign(new Error('2020bb.zip: not a zip archive'), { code: 'zip-corrupt' });
  } };
  const got = await pickGame(db, RomSetCls, [{ name: '2020bb.zip' }], '2020bb');
  if (got.game !== null || got.code !== 'zip-corrupt')
    throw new Error('verdict: ' + JSON.stringify(got));
  if (typeof got.problem !== 'string' || !/could not be read/.test(got.problem))
    throw new Error('problem: ' + JSON.stringify(got));
  if (got.missing.length !== 0 || got.mismatch.length !== 0 ||
      got.parent !== null || got.versionMismatch !== false || got.romset !== null)
    throw new Error('detail: ' + JSON.stringify(got));
  const ko = await pickGame(db, RomSetCls, [{ name: '2020bb.zip' }], '2020bb', { lang: 'ko' });
  if (!/읽지 못했습니다/.test(ko.problem)) throw new Error('ko problem: ' + JSON.stringify(ko.problem));
});

await t('job/pickGame-oom-from-open-rejects', async () => {
  const { GameDb } = await import('./gamedb.js');
  const { pickGame } = await import('./job.js');
  const { coded } = await import('./errors.js');
  const db = await GameDb.load(join(ROOT, 'converter/assets/neogeo_games.json'));
  const boom = coded('oom', 'allocation failed: 123 bytes');
  let caught = null;
  try {
    await pickGame(db, { open: async () => { throw boom; } }, [{ name: '2020bb.zip' }], '2020bb');
  } catch (err) { caught = err; }
  if (caught !== boom || caught?.code !== 'oom')
    throw new Error('OOM swallowed: ' + JSON.stringify({ code: caught?.code, message: caught?.message }));
  const plainOom = new Error('out of memory');
  let plainCaught = null;
  try {
    await pickGame(db, { open: async () => { throw plainOom; } }, [{ name: '2020bb.zip' }], '2020bb');
  } catch (err) { plainCaught = err; }
  if (plainCaught !== plainOom) throw new Error('plain OOM swallowed: ' + JSON.stringify(plainCaught));
});

await t('job/pickGame-uncoded-failure-is-zip-and-message-bounded', async () => {
  const { GameDb } = await import('./gamedb.js');
  const { pickGame } = await import('./job.js');
  const db = await GameDb.load(join(ROOT, 'converter/assets/neogeo_games.json'));
  const long = new Error('x'.repeat(300));
  const got = await pickGame(db, { open: async () => { throw long; } },
    [{ name: '2020bb.zip' }], '2020bb');
  if (got.game !== null || got.code !== 'zip')
    throw new Error('verdict: ' + JSON.stringify(got));
  if (typeof got.problem !== 'string' || !/could not be read: x{120}$/.test(got.problem))
    throw new Error('problem: ' + JSON.stringify(got.problem));
  const thrown = await pickGame(db, { open: async () => { throw 'not an error'; } },
    [{ name: '2020bb.zip' }], '2020bb');
  if (thrown.game !== null || thrown.code !== 'zip' || !/could not be read\.$/.test(thrown.problem))
    throw new Error('non-Error problem: ' + JSON.stringify(thrown));
  if (/not an error/.test(thrown.problem))
    throw new Error('non-Error detail leaked: ' + JSON.stringify(thrown.problem));
});

await t('zipset/split-crc', async () => {
  const { RomSet } = await import('./zipset.js');
  const rom = await RomSet.open([
    join(ROOT, 'roms/kof98h.zip'), join(ROOT, 'roms/kof98.zip'),
  ]);
  const p1 = await rom.read('242-pn1.p1', 0x61ac868a, 'kof98h');
  if (p1.length !== 1048576) throw new Error('p1 len ' + p1.length);
}, true);

// #121: the index comes from the central directory, so judging a romset must
// not inflate chips. A File-shaped source counts the bytes actually read.
const fileSourceOf = (name, bytes) => {
  const f = {
    name, size: bytes.length, bytesRead: 0,
    slice(off, end) {
      f.bytesRead += end - off;
      return { arrayBuffer: async () => bytes.slice(off, end).buffer };
    },
  };
  return f;
};
// Deterministic, poorly compressible bytes so the zip really is ~1MB.
const noise = (n, seed = 1) => {
  const out = new Uint8Array(n);
  let x = seed;
  for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) >>> 0; out[i] = x >>> 24; }
  return out;
};

await t('zipset/index-needs-no-chip-bytes', async () => {
  const { zipSync } = await import('./fflate.js');
  const { RomSet } = await import('./zipset.js');
  const { crc32Bytes } = await import('./job.js');
  const chip = noise(1 << 20);
  const zip = zipSync({ 'big.bin': chip });
  const f = fileSourceOf('big.zip', zip);
  const rom = await RomSet.open([f]);
  if (!rom.has('big.bin', crc32Bytes(chip))) throw new Error('chip not indexed by CRC');
  if (f.bytesRead > 100_000) throw new Error(`read ${f.bytesRead} bytes for a ${zip.length} byte zip`);
});

await t('zipset/lazy-read-returns-entry', async () => {
  const { zipSync } = await import('./fflate.js');
  const { RomSet } = await import('./zipset.js');
  const { crc32Bytes } = await import('./job.js');
  const chip = noise(4096, 7);
  const zip = zipSync({ 'rom.bin': chip }, { level: 0 }); // stored entry
  const rom = await RomSet.open([fileSourceOf('stored.zip', zip)]);
  const got = await rom.read('rom.bin', crc32Bytes(chip), 'testset');
  if (Buffer.compare(Buffer.from(got), Buffer.from(chip)) !== 0) throw new Error('stored entry bytes differ');
  const deflated = zipSync({ 'rom.bin': chip });
  const rom2 = await RomSet.open([fileSourceOf('deflated.zip', deflated)]);
  const got2 = await rom2.read('rom.bin', crc32Bytes(chip), 'testset');
  if (Buffer.compare(Buffer.from(got2), Buffer.from(chip)) !== 0) throw new Error('deflated entry bytes differ');
});

await t('zipset/crc-mismatch-keeps-reason', async () => {
  const { zipSync } = await import('./fflate.js');
  const { RomSet } = await import('./zipset.js');
  const { crc32Bytes } = await import('./job.js');
  const chip = noise(1024, 3);
  const rom = await RomSet.open([fileSourceOf('v1.zip', zipSync({ 'rom.bin': chip }))]);
  const actual = crc32Bytes(chip);
  const expected = (actual ^ 0xdead) >>> 0;
  let msg = '', code = '';
  try { await rom.read('rom.bin', expected, 'kof98h'); } catch (e) { msg = e.message; code = e.code; }
  const want = `rom.bin has CRC ${actual.toString(16)}, expected ${expected.toString(16)}: not the kof98h romset version.`;
  if (msg !== want) throw new Error(`got ${JSON.stringify(msg)}`);
  if (code !== 'crc-mismatch') throw new Error('code: ' + code);
});

await t('zipset/missing-chip-has-code', async () => {
  const { zipSync } = await import('./fflate.js');
  const { RomSet } = await import('./zipset.js');
  const rom = await RomSet.open([fileSourceOf('x.zip', zipSync({ 'a.bin': noise(64, 5) }))]);
  let code = '';
  try { await rom.read('zzz.bin', 0x1234, 'kof98h'); } catch (e) { code = e.code; }
  if (code !== 'missing') throw new Error('code: ' + code);
});

// #339: a chip absent by CRC but present by name is a version mismatch, not a
// missing file; repeated ops list once and keep the game DB order.
await t('zipset/missing-detail-splits-missing-and-mismatch', async () => {
  const { zipSync } = await import('./fflate.js');
  const { RomSet } = await import('./zipset.js');
  const { crc32Bytes } = await import('./job.js');
  const chip = noise(1024, 13);
  const rom = await RomSet.open([fileSourceOf('split.zip', zipSync({ 'present.bin': chip }))]);
  const wrong = (crc32Bytes(chip) ^ 0xdead) >>> 0;
  const g = { regions: [{ ops: [
    { kind: 'load', file: 'present.bin', crc: wrong },
    { kind: 'load', file: 'ghost.bin', crc: 0x1234 },
    { kind: 'load', file: 'ghost.bin', crc: 0x1234 },
    { kind: 'load', file: 'no-crc.bin', crc: null },
    { kind: 'fill', file: 'ignored.bin', crc: 0x5678 },
  ] }] };
  const got = JSON.stringify(rom.missingDetail(g));
  const want = JSON.stringify({ missing: ['ghost.bin'], mismatch: ['present.bin'] });
  if (got !== want) throw new Error(got);
});

await t('zipset/bios-read-code', async () => {
  const { zipSync } = await import('./fflate.js');
  const { BiosSet } = await import('./zipset.js');
  const { crc32Bytes } = await import('./job.js');
  const chip = noise(1024, 41);
  const bios = await BiosSet.open(fileSourceOf('neogeo.zip', zipSync({ 'neo-epo.bin': chip })));
  let code = '';
  try { bios.read({ name: 'sp-s2.sp1', crc: 0x1234, size: 1024 }); } catch (e) { code = e.code; }
  if (code !== 'bios-read') throw new Error('missing chip: ' + code);
  code = '';
  try { bios.read({ name: 'neo-epo.bin', crc: (crc32Bytes(chip) ^ 0xdead) >>> 0, size: 1024 }); } catch (e) { code = e.code; }
  if (code !== 'bios-read') throw new Error('wrong crc: ' + code);
});

await t('zipset/corrupt-bios-zip-is-bios-read', async () => {
  const { BiosSet } = await import('./zipset.js');
  let code = '';
  try { await BiosSet.open(fileSourceOf('neogeo.zip', new Uint8Array(8))); } catch (e) { code = e.code; }
  if (code !== 'bios-read') throw new Error('code: ' + code);
});

// A forged central-directory usize must not bypass the cap: inflate is bounded
// by the declared size, so an oversized stream fails as zip-corrupt.
const patchCentralUsize = (zip, usize) => {
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.length);
  for (let i = zip.length - 22; i >= 0; i--) {
    if (dv.getUint32(i, true) === 0x02014b50) {
      dv.setUint32(i + 24, usize, true);
      return zip;
    }
  }
  throw new Error('no central directory header');
};

await t('zipset/forged-usize-is-bounded', async () => {
  const { zipSync } = await import('./fflate.js');
  const { openZipIndex } = await import('./zipset.js');
  const zip = patchCentralUsize(zipSync({ 'a.bin': noise(4096, 47) }), 64);
  const z = await openZipIndex(fileSourceOf('forged.zip', zip));
  let code = '';
  try { await z.read('a.bin'); } catch (e) { code = e.code; }
  if (code !== 'zip-corrupt') throw new Error('code: ' + code);
});

await t('zipset/caps-stop-bombs-before-inflating', async () => {
  const { zipSync } = await import('./fflate.js');
  const { openZipIndex } = await import('./zipset.js');
  const body = noise(2048, 43);
  const zip = zipSync({ 'a.bin': body, 'b.bin': body });
  const source = () => fileSourceOf('bomb.zip', zip);
  let code = '';
  try { await openZipIndex(source(), { entries: 1 }); } catch (e) { code = e.code; }
  if (code !== 'zip-corrupt') throw new Error('entries cap: ' + code);
  code = '';
  try { await (await openZipIndex(source(), { entryBytes: 1024 })).read('a.bin'); } catch (e) { code = e.code; }
  if (code !== 'zip-corrupt') throw new Error('entry cap: ' + code);
  const z = await openZipIndex(source(), { totalBytes: 3000 });
  await z.read('a.bin');
  code = '';
  try { await z.read('b.bin'); } catch (e) { code = e.code; }
  if (code !== 'zip-corrupt') throw new Error('total cap: ' + code);
});

// #442: the cap check and the increment used to sit on either side of an await,
// so two concurrent reads both passed the cap before either counted its bytes.
// Bytes must be reserved before the await (and released when a read fails).
await t('zipset/concurrent-reads-reserve-total-bytes', async () => {
  const { zipSync } = await import('./fflate.js');
  const { openZipIndex } = await import('./zipset.js');
  const body = noise(2048, 61);
  const zip = zipSync({ 'a.bin': body, 'b.bin': body });
  // bytesSource keeps read() synchronous; each z.read() still yields at its first
  // await, which is the window the two calls used to share.
  const z = await openZipIndex({ name: 'parallel.zip', bytes: zip }, { totalBytes: 3000 });
  const results = await Promise.allSettled([z.read('a.bin'), z.read('b.bin')]);
  const ok = results.filter((r) => r.status === 'fulfilled').length;
  if (ok !== 1) throw new Error(`${ok} reads passed the 3000 byte cap`);
  const rejected = results.find((r) => r.status === 'rejected');
  if (rejected.reason?.code !== 'zip-corrupt') throw new Error('reason: ' + rejected.reason?.code);
  if (z.bytes !== 2048) throw new Error('reserved bytes: ' + z.bytes);
});

// #442: the worker finds a game zip by lowercase name (`files.find`), so a name
// dropped twice would convert the first file twice. Ingest keeps the last drop.
await t('zipset/unique-zips-keep-one-file-per-name', async () => {
  const { uniqueZips } = await import('./zipset.js');
  const first = { name: 'kof98.zip', stamp: 'first' };
  const second = { name: 'KOF98.ZIP', stamp: 'second' };
  const bios = { name: 'neogeo.zip', stamp: 'bios' };
  const got = uniqueZips([first, bios, second]);
  if (got.length !== 2) throw new Error('files: ' + got.map((f) => f.name).join(','));
  const game = got.find((f) => f.name.toLowerCase() === 'kof98.zip');
  if (game?.stamp !== 'second') throw new Error('kept the ' + game?.stamp + ' drop');
  if (!got.includes(bios)) throw new Error('BIOS zip dropped');
});

await t('zipset/truncated-zip-throws', async () => {
  const { zipSync } = await import('./fflate.js');
  const { RomSet } = await import('./zipset.js');
  const zip = zipSync({ 'rom.bin': noise(512, 9) });
  let msg = '', code = '';
  try { await RomSet.open([fileSourceOf('broken.zip', zip.subarray(0, zip.length - 30))]); } catch (e) { msg = e.message; code = e.code; }
  if (!/zip archive|central directory/.test(msg)) throw new Error('expected a zip error, got ' + JSON.stringify(msg));
  if (code !== 'zip-corrupt') throw new Error('code: ' + code);
});

// ── #418 which BIOS a build starts on, and whether the choice was overridden ──
// The rule itself (fall back to the only BIOS present) is intended; the bug was
// silence. These cases pin both halves: what boots, and when to warn.
await t('bioschoice/resolve-follows-the-choice-when-both-chips-are-there', async () => {
  const { resolveBios } = await import('./bioschoice.js');
  const aes = resolveBios({ hasAes: true, hasMvs: true, startMvs: false });
  if (aes.mvs !== false || aes.overridden !== null) throw new Error('AES: ' + JSON.stringify(aes));
  const mvs = resolveBios({ hasAes: true, hasMvs: true, startMvs: true });
  if (mvs.mvs !== true || mvs.overridden !== null) throw new Error('MVS: ' + JSON.stringify(mvs));
});

await t('bioschoice/resolve-reports-an-overridden-aes-choice', async () => {
  const { resolveBios } = await import('./bioschoice.js');
  // #417: the reported case. AES chip absent, MVS chip present, user picked AES.
  const r = resolveBios({ hasAes: false, hasMvs: true, startMvs: false });
  if (r.mvs !== true) throw new Error('should fall back to MVS: ' + JSON.stringify(r));
  if (r.overridden !== 'aes') throw new Error('should report aes: ' + JSON.stringify(r));
});

await t('bioschoice/resolve-reports-an-overridden-mvs-choice', async () => {
  const { resolveBios } = await import('./bioschoice.js');
  const r = resolveBios({ hasAes: true, hasMvs: false, startMvs: true });
  if (r.mvs !== false) throw new Error('should fall back to AES: ' + JSON.stringify(r));
  if (r.overridden !== 'mvs') throw new Error('should report mvs: ' + JSON.stringify(r));
});

await t('bioschoice/automatic-choice-never-reports-an-override', async () => {
  const { resolveBios } = await import('./bioschoice.js');
  // AUTO is not a promise the converter can break, so a lone chip is not news.
  for (const picked of [
    resolveBios({ hasAes: false, hasMvs: true, startMvs: null }),
    resolveBios({ hasAes: true, hasMvs: false, startMvs: null }),
    resolveBios({ hasAes: false, hasMvs: true, startMvs: null, preferMvs: true }),
    resolveBios({ hasAes: true, hasMvs: false, startMvs: null, preferMvs: true }),
  ]) {
    if (picked.overridden !== null) throw new Error('AUTO reported an override: ' + JSON.stringify(picked));
  }
});

await t('bioschoice/automatic-choice-prefers-aes-then-the-cart-rule', async () => {
  const { resolveBios } = await import('./bioschoice.js');
  if (resolveBios({ hasAes: true, hasMvs: true, startMvs: null }).mvs !== false) throw new Error('auto should pick AES');
  if (resolveBios({ hasAes: true, hasMvs: true, startMvs: null, preferMvs: true }).mvs !== true) throw new Error('auto should honour preferMvs');
});

// ── #202 BIOS profile: central directory only, known slots, sfix/lo ─────────
// The table is injectable so the test can use synthetic bytes: real BIOS CRCs
// would need the copyrighted ROMs. Production uses GameDb's table.
const biosFixture = async (entries, seed = 20) => {
  const { zipSync } = await import('./fflate.js');
  const { openZipIndex } = await import('./zipset.js');
  const { crc32Bytes } = await import('./job.js');
  const bytes = {};
  for (const [i, name] of entries.names.entries()) bytes[name] = noise(0x20000, seed + i);
  const table = {
    chips: (entries.chips ?? []).map((name) => ({
      name, crc: crc32Bytes(bytes[name]), size: bytes[name].length,
    })),
    fix: entries.fix ? { name: 'sfix.sfix', crc: crc32Bytes(bytes['sfix.sfix']), size: bytes['sfix.sfix'].length } : undefined,
    zoom: entries.zoom ? { name: '000-lo.lo', crc: crc32Bytes(bytes['000-lo.lo']), size: bytes['000-lo.lo'].length } : undefined,
  };
  const files = Object.fromEntries(entries.names.map((name) => [name, bytes[name]]));
  return { zip: await openZipIndex(fileSourceOf('neogeo.zip', zipSync(files))), table, bytes };
};

await t('biosinfo/profile-lists-known-aes-mvs-and-support-roms', async () => {
  const { biosProfile } = await import('./biosinfo.js');
  const { zip, table } = await biosFixture({
    names: ['neo-epo.bin', 'sp-s2.sp1', 'sfix.sfix', '000-lo.lo'],
    chips: ['neo-epo.bin', 'sp-s2.sp1'], fix: true, zoom: true,
  });
  const p = biosProfile(zip, table);
  const got = JSON.stringify({ aes: p.aes, mvs: p.mvs, sfix: p.sfix, lo: p.lo });
  const want = JSON.stringify({
    aes: [{ name: 'neo-epo.bin', region: 'Europe/Asia' }],
    mvs: [{ name: 'sp-s2.sp1', region: 'Europe/Asia' }],
    sfix: 'ok', lo: 'ok',
  });
  if (!p.present || p.error !== null || got !== want) throw new Error(got);
});

await t('biosinfo/name-with-wrong-crc-is-a-mismatch', async () => {
  const { biosProfile } = await import('./biosinfo.js');
  const { zip, table } = await biosFixture({
    names: ['neo-epo.bin', 'sfix.sfix'],
    chips: ['neo-epo.bin'], fix: true, zoom: false,
  });
  // Same name, different bytes than the table expects: a mismatch, not a clean match or absence.
  table.chips[0].crc ^= 0xdead;
  const p = biosProfile(zip, table);
  if (p.aes.length !== 0) throw new Error('wrong-CRC chip listed as present: ' + JSON.stringify(p.aes));
  if (JSON.stringify(p.mismatch) !== JSON.stringify([{ name: 'neo-epo.bin', region: 'Europe/Asia' }]))
    throw new Error('mismatch: ' + JSON.stringify(p.mismatch));
  if (p.sfix !== 'ok' || p.lo !== 'missing') throw new Error(JSON.stringify({ sfix: p.sfix, lo: p.lo }));
  if (p.unknown !== 0 || p.unibios !== false) throw new Error(JSON.stringify({ unknown: p.unknown, unibios: p.unibios }));
});

await t('biosinfo/classifies-mismatch-unknown-and-unibios', async () => {
  const { biosProfile } = await import('./biosinfo.js');
  const { zip, table } = await biosFixture({
    names: ['neo-epo.bin', 'sp-s.sp1', 'sfix.sfix', 'uni-bios_4_0.rom', 'extra.bin'],
    chips: ['neo-epo.bin', 'sp-s.sp1'], fix: true, zoom: false,
  });
  table.chips[1].crc ^= 0xdead;
  table.fix.crc ^= 0xdead;
  const p = biosProfile(zip, table);
  const got = JSON.stringify({
    aes: p.aes, mvs: p.mvs, mismatch: p.mismatch, sfix: p.sfix, lo: p.lo,
    unknown: p.unknown, unibios: p.unibios,
  });
  const want = JSON.stringify({
    aes: [{ name: 'neo-epo.bin', region: 'Europe/Asia' }],
    mvs: [],
    mismatch: [{ name: 'sp-s.sp1', region: 'Europe/Asia' }],
    sfix: 'mismatch', lo: 'missing', unknown: 1, unibios: true,
  });
  if (got !== want) throw new Error(got);
});

await t('biosinfo/unibios-only-set-is-flagged', async () => {
  const { biosProfile } = await import('./biosinfo.js');
  const { zip, table } = await biosFixture({ names: ['uni-bios_4_0.rom'], chips: [], fix: false, zoom: false });
  const p = biosProfile(zip, table);
  if (p.unibios !== true || p.unknown !== 0) throw new Error(JSON.stringify({ unibios: p.unibios, unknown: p.unknown }));
  if (p.aes.length || p.mvs.length || p.mismatch.length) throw new Error('known slots in a UniBIOS-only set');
  if (p.sfix !== 'missing' || p.lo !== 'missing') throw new Error(JSON.stringify({ sfix: p.sfix, lo: p.lo }));
});

await t('biosinfo/zero-byte-known-slot-is-mismatch', async () => {
  const { zipSync } = await import('./fflate.js');
  const { openZipIndex } = await import('./zipset.js');
  const { biosProfile } = await import('./biosinfo.js');
  const zip = await openZipIndex(fileSourceOf('neogeo.zip', zipSync({
    'sfix.sfix': new Uint8Array(0),
    'uni-bios_4_0.rom': new Uint8Array(0),
  })));
  const table = {
    chips: [],
    fix: { name: 'sfix.sfix', crc: 0xc2ea0cfd, size: 0x20000 },
    zoom: undefined,
  };
  const p = biosProfile(zip, table);
  if (p.sfix !== 'mismatch') throw new Error('sfix: ' + p.sfix);
  if (p.unibios !== true) throw new Error('unibios: ' + p.unibios);
});

await t('biosinfo/no-bios-file-and-unreadable-zip', async () => {
  const { readBiosProfile } = await import('./biosinfo.js');
  const none = await readBiosProfile([fileSourceOf('kof98.zip', new Uint8Array(8))]);
  if (JSON.stringify(none) !== JSON.stringify({ present: false })) throw new Error(JSON.stringify(none));
  const bad = await readBiosProfile([fileSourceOf('neogeo.zip', new Uint8Array(0))]);
  if (bad.present !== true || bad.error !== 'zip') throw new Error(JSON.stringify(bad));
});

await t('biosinfo/profile-needs-no-entry-bytes', async () => {
  const { zipSync } = await import('./fflate.js');
  const f = fileSourceOf('neogeo.zip', zipSync({
    'neo-epo.bin': noise(0x20000, 31), 'sp-s2.sp1': noise(0x20000, 32),
    'sfix.sfix': noise(0x20000, 33), '000-lo.lo': noise(0x20000, 34),
  }));
  const { readBiosProfile } = await import('./biosinfo.js');
  await readBiosProfile([f]);
  if (f.bytesRead > 100_000) throw new Error(`read ${f.bytesRead} bytes of a ${f.size} byte zip`);
});

await t('biosinfo/gaps-split-missing-from-wrong-and-stay-quiet-without-a-profile', async () => {
  const { biosGaps } = await import('./biosinfo.js');
  // #418: a corrupt or absent neogeo.zip has no profile to compare; the pre-Convert
  // hint must stay empty (a stale hint after swapping in a broken zip was a real bug).
  for (const none of [{ present: false }, { present: true, error: 'zip' }]) {
    const g = biosGaps(none);
    for (const sys of ['aes', 'mvs']) {
      if (g[sys].missing.length || g[sys].wrong.length) throw new Error(sys + ': ' + JSON.stringify(g));
    }
  }
  // A chip present under the right name but failing the CRC is `wrong`, not `missing`:
  // the fix is a different romset version, and naming the other file would mislead.
  const table = { chips: [{ name: 'neo-epo.bin' }, { name: 'neo-po.bin' }, { name: 'sp-s2.sp1' }] };
  const wrongCrc = biosGaps({ present: true, error: null, aes: [], mvs: [{ name: 'sp-s2.sp1' }], mismatch: [{ name: 'neo-epo.bin' }] }, table);
  if (JSON.stringify(wrongCrc.aes) !== JSON.stringify({ missing: ['neo-po.bin'], wrong: ['neo-epo.bin'] }))
    throw new Error('wrong crc: ' + JSON.stringify(wrongCrc.aes));
  if (wrongCrc.mvs.missing.length || wrongCrc.mvs.wrong.length) throw new Error('mvs should be satisfied');
});

await t('biosinfo/gaps-name-every-chip-when-none-is-present', async () => {
  const { biosGaps } = await import('./biosinfo.js');
  const table = { chips: [{ name: 'neo-epo.bin' }, { name: 'neo-po.bin' }, { name: 'sp-s2.sp1' }] };
  const g = biosGaps({ present: true, error: null, aes: [], mvs: [], mismatch: [] }, table);
  if (JSON.stringify(g.aes.missing) !== JSON.stringify(['neo-epo.bin', 'neo-po.bin'])) throw new Error('aes: ' + JSON.stringify(g.aes));
  if (JSON.stringify(g.mvs.missing) !== JSON.stringify(['sp-s2.sp1'])) throw new Error('mvs: ' + JSON.stringify(g.mvs));
});

// BuildRegions: kof98h sprites 64MB via 16b interleave
await t('rompack/regions', async () => {
  const { GameDb } = await import('./gamedb.js');
  const { RomSet } = await import('./zipset.js');
  const { buildRegions } = await import('./rompack.js');
  const db = await GameDb.load(join(ROOT, 'converter/assets/neogeo_games.json'));
  const rom = await RomSet.open([join(ROOT, 'roms/kof98h.zip'), join(ROOT, 'roms/kof98.zip')]);
  const r = await buildRegions(db.find('kof98h'), rom);
  if (r.get('sprites').length !== 67108864) throw new Error('sprites len');
}, true);

// Art: icon 48x48 + banner 256x128 PNG (node: canvas stub via pure-JS PNG writer)
await t('art/png-spec', async () => {
  const { iconPng, bannerPng } = await import('./art.js');
  const ic = await iconPng("The King of Fighters '98");
  const bn = await bannerPng("The King of Fighters '98");
  const dim = (b) => [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (JSON.stringify(dim(ic)) !== '[48,48]') throw new Error('icon dim');
  if (JSON.stringify(dim(bn)) !== '[256,128]') throw new Error('banner dim');
});

// ── #74 batch list/status model (pure, DOM-free) ──────────────────────────
// The page shows the recognized-games list before converting, then tracks
// each row through pending → running → done/failed. Blocked rows never run,
// and one failure must not stop the others.
const TWO_READY_ONE_BLOCKED = () => ([
  { name: 'nam1975.zip', title: 'NAM-1975', rom: 'nam1975', ok: true, problem: null },
  { name: 'notagame.zip', title: null, rom: null, ok: false, code: 'notromset', problem: "'notagame' is not a MAME Neo Geo romset name." },
  { name: 'mslug.zip', title: 'Metal Slug', rom: 'mslug', ok: true, problem: null },
]);

await t('batch/create-lists-ready-and-blocked', async () => {
  const { createBatch, STATUS } = await import('./batch.js');
  const b = createBatch(TWO_READY_ONE_BLOCKED());
  if (b.length !== 3) throw new Error('rows ' + b.length);
  if (b[0].status !== STATUS.PENDING || b[1].status !== STATUS.BLOCKED || b[2].status !== STATUS.PENDING)
    throw new Error('statuses ' + b.map((r) => r.status));
  if (b[1].problem == null || b[0].title !== 'NAM-1975' || b[0].name !== 'nam1975.zip')
    throw new Error('row fields lost');
  // #327: the page turns this stable code into plain words.
  if (b[1].code !== 'notromset' || b[0].code !== null) throw new Error('codes ' + b.map((r) => r.code));
});

await t('batch/summary-counts-ready-blocked', async () => {
  const { createBatch, summary } = await import('./batch.js');
  const s = summary(createBatch(TWO_READY_ONE_BLOCKED()));
  const want = { total: 3, ready: 2, blocked: 1, done: 0, failed: 0, running: 0, finished: 0 };
  if (JSON.stringify(s) !== JSON.stringify(want)) throw new Error(JSON.stringify(s));
});

await t('batch/blocked-never-runs', async () => {
  const { createBatch, markRunning, markFailed, markDone, summary, STATUS } = await import('./batch.js');
  const b = createBatch(TWO_READY_ONE_BLOCKED());
  markRunning(b, 1);
  markFailed(b, 1, 'must not run');
  markDone(b, 1, { name: 'nope' });
  if (b[1].status !== STATUS.BLOCKED) throw new Error('blocked row changed to ' + b[1].status);
  if (b[1].detail !== '') throw new Error('blocked row got detail');
  const s = summary(b);
  if (s.running !== 0 || s.done !== 0 || s.failed !== 0) throw new Error(JSON.stringify(s));
});

await t('batch/running-progress-done', async () => {
  const { createBatch, markRunning, progress, markDone, summary, STATUS } = await import('./batch.js');
  const b = createBatch(TWO_READY_ONE_BLOCKED());
  markRunning(b, 0);
  progress(b, 0, 'romfs', 'compressing 42%');
  if (b[0].status !== STATUS.RUNNING) throw new Error('not running');
  if (b[0].step !== 'romfs' || b[0].detail !== 'compressing 42%') throw new Error('progress not stored');
  if (summary(b).running !== 1) throw new Error('running count');
  markDone(b, 0, { name: 'nam1975-web.cia', mb: 12.3 });
  const s = summary(b);
  if (b[0].status !== STATUS.DONE || b[0].result.name !== 'nam1975-web.cia') throw new Error('not done');
  if (s.done !== 1 || s.running !== 0 || s.finished !== 1) throw new Error(JSON.stringify(s));
});

await t('batch/failure-is-isolated', async () => {
  const { createBatch, markRunning, progress, markDone, markFailed, summary, STATUS } = await import('./batch.js');
  const b = createBatch([
    { name: 'a.zip', title: 'A', ok: true, problem: null },
    { name: 'b.zip', title: 'B', ok: true, problem: null },
    { name: 'c.zip', title: 'C', ok: true, problem: null },
  ]);
  markRunning(b, 0); progress(b, 0, 'load', 'reading zips');
  markFailed(b, 0, 'ROM files are missing (201-p1.p1)');
  if (b[0].status !== STATUS.FAILED || b[0].detail === '') throw new Error('failure not recorded');
  markRunning(b, 1); markDone(b, 1, { name: 'b-web.cia', mb: 9 });
  markRunning(b, 2); markDone(b, 2, { name: 'c-web.cia', mb: 9 });
  const s = summary(b);
  const want = { total: 3, ready: 3, blocked: 0, done: 2, failed: 1, running: 0, finished: 3 };
  if (JSON.stringify(s) !== JSON.stringify(want)) throw new Error(JSON.stringify(s));
  if (b[0].detail !== 'ROM files are missing (201-p1.p1)') throw new Error('failure reason lost');
  if (b[1].result.name !== 'b-web.cia' || b[2].result.name !== 'c-web.cia') throw new Error('other results lost');
});

await t('batch/cancel-returns-running-row-to-pending', async () => {
  const { createBatch, markRunning, markPending, summary, STATUS } = await import('./batch.js');
  const b = createBatch([{ name: 'a.zip', title: 'A', ok: true, problem: null }]);
  markRunning(b, 0);
  markPending(b, 0);
  if (b[0].status !== STATUS.PENDING) throw new Error('status ' + b[0].status);
  const s = summary(b);
  if (s.running !== 0 || s.failed !== 0 || s.done !== 0) throw new Error(JSON.stringify(s));
  markRunning(b, 0);
  if (b[0].status !== STATUS.RUNNING) throw new Error('cannot restart after cancel');
});

// #338: after a normal batch end the list shows done → failed → pending/running
// → blocked, keeping zip order inside each group. The batch array itself never
// moves: its index keys failInfo/batchSource/rowEls and the ZIP entry order.
const statusRow = (status) => ({ name: status, ok: status !== 'blocked', status });

await t('batch/display-order-groups-stable', async () => {
  const { displayOrder, STATUS } = await import('./batch.js');
  const batch = [
    statusRow(STATUS.DONE),
    statusRow(STATUS.BLOCKED),
    statusRow(STATUS.FAILED),
    statusRow(STATUS.PENDING),
    statusRow(STATUS.DONE),
  ];
  const before = batch.map((r) => r.status);
  const order = displayOrder(batch);
  if (JSON.stringify(order) !== JSON.stringify([0, 4, 2, 3, 1]))
    throw new Error('order ' + JSON.stringify(order));
  if (JSON.stringify(batch.map((r) => r.status)) !== JSON.stringify(before))
    throw new Error('batch mutated');
});

await t('batch/display-order-running-unknown-permutation', async () => {
  const { displayOrder, STATUS } = await import('./batch.js');
  const batch = [
    { status: 'unknown' },
    statusRow(STATUS.RUNNING),
    statusRow(STATUS.BLOCKED),
    statusRow(STATUS.FAILED),
    statusRow(STATUS.PENDING),
    statusRow(STATUS.DONE),
  ];
  const order = displayOrder(batch);
  // running joins the pending group; an unknown status goes last.
  if (JSON.stringify(order) !== JSON.stringify([5, 3, 1, 4, 2, 0]))
    throw new Error('order ' + JSON.stringify(order));
  const seen = new Set(order);
  if (seen.size !== batch.length || order.some((i) => i < 0 || i >= batch.length))
    throw new Error('not a permutation: ' + JSON.stringify(order));
});

// #340: the silent makerom stage shows elapsed seconds, never a fake percent.
await t('batch/cia-elapsed-text', async () => {
  const { elapsedText } = await import('./batch.js');
  const want = [[0, '0.0s'], [1800, '1.8s'], [61200, '61.2s'], [-50, '0.0s']];
  for (const [ms, text] of want) {
    const got = elapsedText(ms);
    if (got !== text) throw new Error(`${ms}ms -> ${got}`);
  }
});

// ── #74 preflight judgment against real romsets (skipped when roms/ absent) ──
// The list's "convertible / why not" rules must be the same ones conversion
// uses, so these drive the real GameDb/pickGame path with real zip files.
const romFile = (name) => ({
  name,
  arrayBuffer: async () => {
    const d = readFileSync(join(ROOT, 'roms', name));
    return d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength);
  },
});
const fakeZip = (name) => ({ name, arrayBuffer: async () => new ArrayBuffer(0) });
const preflightFixture = async () => {
  const { GameDb } = await import('./gamedb.js');
  const { RomSet } = await import('./zipset.js');
  const mod = await import('./preflight.js');
  return { db: await GameDb.load(join(ROOT, 'converter/assets/neogeo_games.json')), RomSet, ...mod };
};

await t('preflight/ready-blocked-reasons', async () => {
  const { db, RomSet, preflight } = await preflightFixture();
  const rows = await preflight(db, RomSet, [
    romFile('nam1975.zip'), romFile('kof98h.zip'), fakeZip('notagame.zip'), romFile('neogeo.zip'),
  ]);
  const by = Object.fromEntries(rows.map((r) => [r.name, r]));
  if (rows.length !== 3) throw new Error('rows ' + rows.length);
  if (!by['nam1975.zip'].ok) throw new Error('nam1975 blocked: ' + by['nam1975.zip'].problem);
  // #125: rows carry the canonical romset name, never the dropped zip's name.
  if (by['nam1975.zip'].set !== 'nam1975') throw new Error('nam1975 set: ' + by['nam1975.zip'].set);
  if (by['kof98h.zip'].ok || !/missing/i.test(by['kof98h.zip'].problem))
    throw new Error('kof98h should miss its parent chips: ' + JSON.stringify(by['kof98h.zip']));
  if (by['kof98h.zip'].set !== 'kof98h') throw new Error('kof98h set: ' + by['kof98h.zip'].set);
  if (by['notagame.zip'].ok || !/not a MAME Neo Geo romset/.test(by['notagame.zip'].problem))
    throw new Error('unknown zip reason: ' + JSON.stringify(by['notagame.zip']));
  if (by['notagame.zip'].set !== null) throw new Error('unknown set: ' + by['notagame.zip'].set);
  // #327: blocked rows carry the stable code the page turns into plain words.
  if (by['nam1975.zip'].code !== null) throw new Error('ready code: ' + by['nam1975.zip'].code);
  if (by['kof98h.zip'].code !== 'missing') throw new Error('missing code: ' + by['kof98h.zip'].code);
  if (by['notagame.zip'].code !== 'notromset') throw new Error('romset code: ' + by['notagame.zip'].code);
}, true);

// #79: blocked reasons follow the page language, so the KO page does not show
// the worker's English sentence; the reason names the MAME-only input rule.
await t('preflight/korean-unknown-romset-reason', async () => {
  const { db, RomSet, preflight } = await preflightFixture();
  const rows = await preflight(db, RomSet, [fakeZip('notagame.zip')], { lang: 'ko' });
  if (rows[0].ok || !/MAME/.test(rows[0].problem) || !/롬셋/.test(rows[0].problem))
    throw new Error('expected a Korean MAME romset reason: ' + JSON.stringify(rows[0]));
  if (rows[0].set !== null) throw new Error('unknown romset leaked a set: ' + rows[0].set);
  if (rows[0].code !== 'notromset') throw new Error('code ' + rows[0].code);
});

await t('preflight/korean-unsupported-cart-reason', async () => {
  const { db, RomSet, preflight } = await preflightFixture();
  const rows = await preflight(db, RomSet, [fakeZip('fatfury2.zip')], { lang: 'ko' });
  if (rows[0].ok || !/보호 칩/.test(rows[0].problem))
    throw new Error('expected a Korean unsupported-cart reason: ' + JSON.stringify(rows[0]));
  if (rows[0].code !== 'unsupported') throw new Error('code ' + rows[0].code);
});

await t('preflight/missing-bios-blocks-ready-game', async () => {
  const { db, RomSet, preflight, BIOS_MISSING } = await preflightFixture();
  const rows = await preflight(db, RomSet, [romFile('nam1975.zip')]);
  if (rows[0].ok !== false || rows[0].problem !== BIOS_MISSING) throw new Error(JSON.stringify(rows[0]));
  if (rows[0].code !== 'bios') throw new Error('code ' + rows[0].code);
}, true);

await t('preflight/korean-missing-bios-reason', async () => {
  const { db, RomSet, preflight } = await preflightFixture();
  const rows = await preflight(db, RomSet, [romFile('nam1975.zip')], { lang: 'ko' });
  if (rows[0].ok !== false || !/neogeo\.zip/.test(rows[0].problem) || !/바이오스/.test(rows[0].problem))
    throw new Error('expected a Korean missing-BIOS reason: ' + JSON.stringify(rows[0]));
}, true);

await t('preflight/korean-missing-chips-reason', async () => {
  const { db, RomSet, preflight } = await preflightFixture();
  const rows = await preflight(db, RomSet, [romFile('kof98h.zip')], { lang: 'ko' });
  // Missing chips is a parent-zip / revision problem, not a "wrong format" one:
  // keep the C# CiaBuilder wording and do not append the MAME-only sentence.
  if (rows[0].ok !== false || !/롬 파일이 빠졌습니다/.test(rows[0].problem) || /MAME/.test(rows[0].problem))
    throw new Error('expected a Korean missing-chips reason: ' + JSON.stringify(rows[0]));
  if (rows[0].code !== 'missing') throw new Error('code ' + rows[0].code);
}, true);

await t('preflight/korean-corrupt-zip-reason', async () => {
  const { db, RomSet, preflight } = await preflightFixture();
  const rows = await preflight(db, RomSet, [fakeZip('nam1975.zip')], { lang: 'ko' });
  if (rows[0].ok || !/읽지 못했습니다/.test(rows[0].problem))
    throw new Error('expected a Korean unreadable-zip reason: ' + JSON.stringify(rows[0]));
  if (rows[0].code !== 'zip-corrupt') throw new Error('code ' + rows[0].code);
});

// #327: the two most common blocked codes are reachable without ROM files, so
// CI (which has no roms/) still proves the row carries the right reason.
await t('preflight/bios-and-missing-codes-without-roms', async () => {
  const { db, preflight } = await preflightFixture();
  const fakeSet = (missing, mismatch = []) => ({
    open: async () => ({ missingDetail: () => ({ missing, mismatch }) }),
  });
  const bios = await preflight(db, fakeSet([]), [fakeZip('nam1975.zip')]);
  if (bios[0].ok || bios[0].code !== 'bios') throw new Error('bios: ' + JSON.stringify(bios[0]));
  const missing = await preflight(db, fakeSet(['201-p1.p1']), [fakeZip('nam1975.zip')]);
  if (missing[0].ok || missing[0].code !== 'missing') throw new Error('missing: ' + JSON.stringify(missing[0]));
});

// #339: a blocked row carries the chips, parent romset and version flag the
// plain detail line needs; a ready row leaves every field empty.
await t('preflight/blocked-row-carries-chip-detail', async () => {
  const { db, preflight } = await preflightFixture();
  const fakeSet = (missing, mismatch = []) => ({
    open: async () => ({ missingDetail: () => ({ missing, mismatch }) }),
  });
  const [kof] = await preflight(db, fakeSet(['242-m1.m1', '242-p1.p1']), [fakeZip('kof98h.zip')], { lang: 'ko' });
  if (kof.ok || kof.code !== 'missing') throw new Error('blocked: ' + JSON.stringify(kof));
  if (JSON.stringify(kof.missing) !== '["242-m1.m1","242-p1.p1"]') throw new Error('missing: ' + JSON.stringify(kof));
  if (kof.mismatch.length !== 0 || kof.parent !== 'kof98' || kof.versionMismatch !== false)
    throw new Error('detail: ' + JSON.stringify(kof));

  const [wrong] = await preflight(db, fakeSet([], ['242-pn1.p1']), [fakeZip('kof98h.zip')]);
  if (wrong.ok || wrong.code !== 'crc-mismatch' || wrong.versionMismatch !== true)
    throw new Error('version: ' + JSON.stringify(wrong));
  if (JSON.stringify(wrong.mismatch) !== '["242-pn1.p1"]') throw new Error('mismatch: ' + JSON.stringify(wrong));

  const [ready] = await preflight(db, fakeSet([]), [fakeZip('nam1975.zip'), fakeZip('neogeo.zip')]);
  if (!ready.ok) throw new Error('ready: ' + JSON.stringify(ready));
  if (ready.missing.length !== 0 || ready.mismatch.length !== 0 || ready.parent !== null || ready.versionMismatch !== false)
    throw new Error('ready detail: ' + JSON.stringify(ready));
});

await t('preflight/clone-with-parent-zip-is-ready', async () => {
  const { db, RomSet, preflight } = await preflightFixture();
  const rows = await preflight(db, RomSet, [romFile('kof98h.zip'), romFile('kof98.zip'), romFile('neogeo.zip')]);
  const k = rows.find((r) => r.name === 'kof98h.zip');
  if (!k?.ok) throw new Error('kof98h with parent should be ready: ' + JSON.stringify(rows));
}, true);

// ── #75 custom art cover crop (Art.cs Fit: scale to fill, crop evenly) ─────
// Fixed whole-pixel examples, no half-way rounding ties: dw/dh are the
// rounded scaled size and dx/dy centre the overflow (negative = cropped).
const sameRect = (got, want) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) throw new Error(`${g} != ${w}`);
};

await t('art/coverRect-landscape', async () => {
  const { coverRect } = await import('./art.js');
  sameRect(coverRect(300, 100, 48, 48), { dx: -48, dy: 0, dw: 144, dh: 48 });
});

await t('art/coverRect-portrait', async () => {
  const { coverRect } = await import('./art.js');
  sameRect(coverRect(100, 300, 48, 48), { dx: 0, dy: -48, dw: 48, dh: 144 });
});

await t('art/coverRect-exact-size', async () => {
  const { coverRect } = await import('./art.js');
  sameRect(coverRect(48, 48, 48, 48), { dx: 0, dy: 0, dw: 48, dh: 48 });
  sameRect(coverRect(256, 128, 256, 128), { dx: 0, dy: 0, dw: 256, dh: 128 });
});

await t('art/coverRect-banner', async () => {
  const { coverRect } = await import('./art.js');
  sameRect(coverRect(800, 450, 256, 128), { dx: 0, dy: -8, dw: 256, dh: 144 });
});

// No canvas in Node: a custom picture must fail with a clear browser-only
// message instead of silently drawing the automatic art.
await t('art/image-needs-browser-canvas', async () => {
  const { iconPng } = await import('./art.js');
  let message = '';
  try { await iconPng('NAM-1975', { width: 10, height: 10 }); } catch (e) { message = String(e.message); }
  if (!/browser-only/.test(message)) throw new Error('expected browser-only error, got ' + JSON.stringify(message));
});

// ── #76 icon/banner choices per batch row (pure, DOM-free) ────────────────
// A batch row starts automatic. The page can set an icon and/or banner File
// on one row without touching the others; status transitions and blocked rows
// must leave that choice alone. The conversion message is built from
// artPayload(): null means "keep the automatic picture".
const artFile = (name) => ({ name });

await t('batch/art-starts-empty', async () => {
  const { createBatch, hasArt, artLabel } = await import('./batch.js');
  const b = createBatch(TWO_READY_ONE_BLOCKED());
  for (const row of b) {
    if (JSON.stringify(row.art) !== '{"icon":null,"banner":null}') throw new Error('art ' + JSON.stringify(row.art));
    if (hasArt(row) || artLabel(row) !== '') throw new Error('row should start automatic');
  }
});

await t('batch/art-per-row-independent', async () => {
  const { createBatch, setArt, clearArt, hasArt } = await import('./batch.js');
  const b = createBatch([
    { name: 'nam1975.zip', title: 'NAM-1975', ok: true, problem: null },
    { name: 'kof98.zip', title: "The King of Fighters '98", ok: true, problem: null },
    { name: 'mslug.zip', title: 'Metal Slug', ok: true, problem: null },
  ]);
  const aIcon = artFile('a-icon.png'), bBanner = artFile('b-banner.png');
  setArt(b, 0, { icon: aIcon, banner: null });
  setArt(b, 1, { icon: null, banner: bBanner });
  if (b[0].art.icon !== aIcon || b[0].art.banner !== null) throw new Error('row 0 art wrong');
  if (b[1].art.icon !== null || b[1].art.banner !== bBanner) throw new Error('row 1 art wrong');
  if (hasArt(b[2])) throw new Error('row 2 should stay automatic');
  clearArt(b, 0);
  if (hasArt(b[0]) || !hasArt(b[1])) throw new Error('clearing row 0 touched row 1');
  setArt(b, 1, null);
  if (hasArt(b[1]) || b[1].art.icon !== null || b[1].art.banner !== null) throw new Error('setArt(null) did not clear');
});

await t('batch/art-survives-status-transitions', async () => {
  const {
    createBatch, setArt, markRunning, progress, markDone, markFailed, markPending, artLabel,
  } = await import('./batch.js');
  const b = createBatch([
    { name: 'a.zip', title: 'A', ok: true, problem: null },
    { name: 'b.zip', title: 'B', ok: true, problem: null },
    { name: 'c.zip', title: 'C', ok: true, problem: null },
  ]);
  const icon = artFile('a.png'), banner = artFile('banner.png');
  setArt(b, 0, { icon, banner });
  markRunning(b, 0);
  progress(b, 0, 'art', 'icon + banner');
  markDone(b, 0, { name: 'a-web.cia', mb: 1 });
  if (b[0].art.icon !== icon || b[0].art.banner !== banner || artLabel(b[0]) !== 'icon+banner')
    throw new Error('done dropped art');
  markRunning(b, 1);
  markFailed(b, 1, 'boom');
  if (b[1].art.icon !== null || b[1].art.banner !== null) throw new Error('failure invented art');
  setArt(b, 2, { icon: null, banner });
  markRunning(b, 2);
  markPending(b, 2);
  if (b[2].art.banner !== banner) throw new Error('cancel dropped art');
  // A failed row keeps its picture: editing the row before a later retry is
  // allowed, and the list still shows what was chosen.
  setArt(b, 1, { icon, banner: null });
  if (b[1].art.icon !== icon) throw new Error('failed row cannot hold art');
});

await t('batch/art-blocked-rows-ignore-set', async () => {
  const { createBatch, setArt, clearArt, hasArt, artLabel, artPayload } = await import('./batch.js');
  const b = createBatch(TWO_READY_ONE_BLOCKED());
  setArt(b, 1, { icon: artFile('x.png'), banner: artFile('y.png') });
  if (hasArt(b[1]) || artLabel(b[1]) !== '') throw new Error('blocked row got art');
  if (artPayload(b[1]) !== null) throw new Error('blocked row payload');
  clearArt(b, 1);
  if (JSON.stringify(b[1].art) !== '{"icon":null,"banner":null}') throw new Error('blocked row art changed');
  // Out-of-range / missing rows are inert, not a crash.
  setArt(b, 99, { icon: artFile('z.png') });
  setArt(null, 0, { icon: artFile('z.png') });
});

await t('batch/art-label-and-payload', async () => {
  const { createBatch, setArt, artLabel, hasArt, artPayload } = await import('./batch.js');
  const b = createBatch([
    { name: 'a.zip', title: 'A', ok: true, problem: null },
    { name: 'b.zip', title: 'B', ok: true, problem: null },
    { name: 'c.zip', title: 'C', ok: true, problem: null },
  ]);
  const icon = artFile('icon.png'), banner = artFile('banner.png');
  setArt(b, 0, { icon, banner: null });
  setArt(b, 1, { icon, banner });
  if (artLabel(b[0]) !== 'icon' || artLabel(b[1]) !== 'icon+banner' || artLabel(b[2]) !== '')
    throw new Error(`${artLabel(b[0])} / ${artLabel(b[1])} / ${artLabel(b[2])}`);
  if (!hasArt(b[0]) || hasArt(b[2])) throw new Error('hasArt wrong');
  if (JSON.stringify(artPayload(b[0])) !== '{"icon":{"name":"icon.png"},"banner":null}')
    throw new Error('icon-only payload ' + JSON.stringify(artPayload(b[0])));
  if (artPayload(b[2]) !== null) throw new Error('automatic row must send null art');
  setArt(b, 0, { icon: null, banner });
  if (artLabel(b[0]) !== 'banner') throw new Error('banner-only label');
});

// ── #81 recognition/overall progress + all-results ZIP (pure) ────────────
// The recognition bar counts game zips, the overall bar maps a worker stage
// onto one game (or completed games + current game), and "download all" zips
// the finished files byte-for-byte under their per-row names.

await t('preflight/progress-callback-per-game-zip', async () => {
  const { db, RomSet, preflight } = await preflightFixture();
  const calls = [];
  await preflight(db, RomSet, [fakeZip('a.zip'), fakeZip('b.zip'), fakeZip('neogeo.zip')], {
    onProgress: (done, total, name) => calls.push([done, total, name]),
  });
  const want = [[0, 2, null], [1, 2, 'a.zip'], [2, 2, 'b.zip']];
  if (JSON.stringify(calls) !== JSON.stringify(want)) throw new Error(JSON.stringify(calls));
});

await t('progress/stage-fraction-windows', async () => {
  const { stageFraction } = await import('./progress.js');
  if (stageFraction('load', 0.05) !== 0.05) throw new Error('load');
  if (stageFraction('romfs', 0.1) !== 0.1 || stageFraction('romfs', 0.65) !== 0.65) throw new Error('romfs');
  if (stageFraction('art', 0) !== 0.7 || stageFraction('cia', 0) !== 0.85) throw new Error('stage floors');
  if (stageFraction('cia', 0.9) !== 0.9) throw new Error('pack');
  if (stageFraction('cia', 99) !== 1) throw new Error('high clamp');
  if (stageFraction('load', undefined) !== 0 || stageFraction('bogus', 0.5) !== 0) throw new Error('missing stage');
});

await t('progress/batch-fraction-serial-and-capped', async () => {
  const { batchFraction } = await import('./progress.js');
  const near = (got, want, tag) => { if (Math.abs(got - want) > 1e-9) throw new Error(`${tag}: ${got} != ${want}`); };
  // serial (one game in flight) matches the old per-index timeline
  near(batchFraction({ ready: 3, done: 0, running: [{ step: 'load', frac: 0.05 }] }), 0.05 / 3, 'first game');
  near(batchFraction({ ready: 3, done: 1, running: [{ step: 'romfs', frac: 0.65 }] }), 1.65 / 3, 'second game');
  near(batchFraction({ ready: 3, done: 2, running: [{ step: 'cia', frac: 0.85 }] }), 2.85 / 3, 'third game');
  if (batchFraction({ ready: 3, done: 2, running: [{ step: 'cia', frac: 1 }] }) !== 0.99) throw new Error('not capped at 99%');
  near(batchFraction({ ready: 0 }), 0, 'empty ready');
  near(batchFraction({ ready: 2, done: 9, running: [{ step: 'cia', frac: 1 }] }), 0.99, 'done clamp');
});

await t('progress/batch-fraction-parallel-is-monotonic', async () => {
  const { batchFraction } = await import('./progress.js');
  const ready = 4;
  let done = 0, last = -1;
  // four games in flight, finishing one at a time while a fresh one starts
  const stages = [['load', 0.05], ['romfs', 0.3], ['romfs', 0.65], ['art', 0.8], ['cia', 0.9]];
  const running = [[0, 'load', 0.05], [1, 'load', 0.05], [2, 'load', 0.05], [3, 'load', 0.05]];
  for (let step = 0; step < stages.length; step++) {
    for (const r of running) { r[1] = stages[step][0]; r[2] = stages[step][1]; }
    const f = batchFraction({ ready, done, running: running.map(([, s2, x]) => ({ step: s2, frac: x })) });
    if (f < last) throw new Error(`went backwards at step ${step}: ${f} < ${last}`);
    last = f;
  }
  if (last > 0.99) throw new Error('overshot 99%');
  // each finished game frees a slot: done+1 while the replacement starts at 0
  const before = batchFraction({ ready, done: 3, running: [{ step: 'cia', frac: 1 }] });
  const after = batchFraction({ ready, done: 4, running: [] });
  if (after < before) throw new Error(`finish went backwards: ${after} < ${before}`);
});

await t('batch/pool-size-memory-first', async () => {
  const { poolSize } = await import('./batch.js');
  const eq = (got, want, tag) => { if (got !== want) throw new Error(`${tag}: ${got} != ${want}`); };
  eq(poolSize({ ready: 9, cores: 8 }), 4, 'capped at 4');
  eq(poolSize({ ready: 2, cores: 8 }), 2, 'never more than games');
  eq(poolSize({ ready: 9, cores: 2 }), 1, 'one spare core -> 1');
  eq(poolSize({ ready: 9, cores: 8, memory: 4 }), 1, '4GB device -> 1');
  eq(poolSize({ ready: 9, cores: 8, mobile: true }), 1, 'mobile without memory -> 1');
  eq(poolSize({ ready: 9, cores: 8, mobile: true, memory: 8 }), 4, 'mobile that reports 8GB keeps its cores');
  eq(poolSize({}), 1, 'unknown device -> 1');
});

await t('progress/percent-text', async () => {
  const { percentText } = await import('./progress.js');
  if (percentText(0.678) !== '68%' || percentText(0) !== '0%' || percentText(1) !== '100%') throw new Error('percent');
  if (percentText(-1) !== '0%' || percentText(2) !== '100%') throw new Error('percent clamp');
});

await t('bundle/zip-roundtrip-stored', async () => {
  const { zipBlob } = await import('./bundle.js');
  const { unzipSync } = await import('./fflate.js');
  const a = new Uint8Array([1, 2, 3, 4, 5]);
  const b = new Uint8Array(1024).fill(7);
  const zip = new Uint8Array(await (await zipBlob([{ name: 'a-web.cia', bytes: a }, { name: 'b.neo3ds', bytes: b }])).arrayBuffer());
  const out = unzipSync(zip);
  if (JSON.stringify(Object.keys(out).sort()) !== '["a-web.cia","b.neo3ds"]') throw new Error('names ' + Object.keys(out));
  if (out['a-web.cia'].join(',') !== '1,2,3,4,5') throw new Error('a bytes');
  if (out['b.neo3ds'].length !== 1024 || out['b.neo3ds'][1023] !== 7) throw new Error('b bytes');
});

await t('bundle/zip-matches-system-unzip', async () => {
  const { zipChunks } = await import('./zipwrite.js');
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  // The whole point is to read the archive with something that is not fflate.
  // A machine without Info-ZIP skips rather than reporting a ZIP bug.
  try { execFileSync('unzip', ['-v'], { stdio: 'pipe' }); }
  catch { console.log('SKIP bundle/zip-matches-system-unzip (no unzip binary)'); return; }
  const big = new Uint8Array(200_000);
  for (let i = 0; i < big.length; i++) big[i] = (i * 37) & 0xff;
  const entries = [{ name: 'a-web.cia', bytes: new Uint8Array([1, 2, 3]) }, { name: 'dir/b.neo3ds', bytes: big }];
  const chunks = [];
  for await (const chunk of zipChunks(entries, { chunkSize: 8192 })) chunks.push(chunk);
  const dir = mkdtempSync(join(tmpdir(), 'neo3ds-zip-'));
  const path = join(dir, 'out.zip');
  try {
    writeFileSync(path, Buffer.concat(chunks.map((c) => Buffer.from(c))));
    const listing = execFileSync('unzip', ['-Z1', path], { encoding: 'utf8' }).trim().split('\n');
    if (listing.join(',') !== 'a-web.cia,dir/b.neo3ds') throw new Error('listing ' + listing.join(','));
    execFileSync('unzip', ['-t', path], { encoding: 'utf8' }); // throws on a CRC mismatch
    const got = execFileSync('unzip', ['-p', path, 'dir/b.neo3ds'], { encoding: 'buffer' });
    if (got.length !== big.length || got[12345] !== big[12345]) throw new Error('payload differs');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// #387: past 4 GiB the 32-bit fields cannot hold the offsets, so the writer
// must emit ZIP64 records — otherwise the archive opens but the last entries
// read garbage. The 4 GiB payload is generated on the fly and dropped, so the
// test costs seconds of CPU rather than 4 GiB of disk.
await t('bundle/zip64-for-huge-bundle', async () => {
  const { zipChunks } = await import('./zipwrite.js');
  const HUGE = 0x1_0000_0000 + (1 << 20); // 4 GiB + 1 MiB
  const zeros = new Uint8Array(8 << 20);
  const source = {
    size: HUGE,
    stream() {
      let left = HUGE;
      return new ReadableStream({
        pull(c) {
          if (left <= 0) { c.close(); return; }
          const n = Math.min(zeros.length, left);
          left -= n;
          c.enqueue(n === zeros.length ? zeros : zeros.subarray(0, n));
        },
      });
    },
  };
  // Records are tiny; the payload is not. Keep only what the reader needs.
  const records = [];
  let size = 0;
  for await (const chunk of zipChunks([
    { name: 'first.cia', source },
    { name: 'last.cia', bytes: new Uint8Array([1, 2, 3]) },
  ], { chunkSize: 8 << 20 })) {
    if (chunk.length <= 1024) records.push({ at: size, bytes: Buffer.from(chunk) });
    size += chunk.length;
  }
  const buf = Buffer.concat(records.map((r) => r.bytes));

  const eocd = buf.subarray(buf.length - 22);
  if (eocd.readUInt32LE(0) !== 0x06054b50) throw new Error('no EOCD at the end');
  if (eocd.readUInt16LE(8) !== 0xffff || eocd.readUInt16LE(10) !== 0xffff)
    throw new Error('EOCD counts are not the ZIP64 sentinel');
  if (eocd.readUInt32LE(12) !== 0xffffffff || eocd.readUInt32LE(16) !== 0xffffffff)
    throw new Error('EOCD size/offset are not the ZIP64 sentinel');
  const locator = buf.subarray(buf.length - 42, buf.length - 22);
  if (locator.readUInt32LE(0) !== 0x07064b50) throw new Error('no ZIP64 locator');
  if (Number(locator.readBigUInt64LE(8)) !== size - 22 - 20 - 56) throw new Error('locator points elsewhere');
  const eocd64 = buf.subarray(buf.length - 98, buf.length - 42);
  if (eocd64.readUInt32LE(0) !== 0x06064b50) throw new Error('no ZIP64 EOCD');
  if (eocd64.readBigUInt64LE(4) !== 44n) throw new Error('bad ZIP64 EOCD size');
  if (eocd64.readBigUInt64LE(24) !== 2n) throw new Error('ZIP64 EOCD count is not 2');
  const cdSize = Number(eocd64.readBigUInt64LE(40));
  const cdAt = Number(eocd64.readBigUInt64LE(48));
  if (cdAt + cdSize + 56 + 20 + 22 !== size) throw new Error('central directory bounds do not add up');

  const cdStart = buf.length - 98 - cdSize;
  const cd = buf.subarray(cdStart, cdStart + cdSize);
  const recs = [];
  for (let p = 0; p + 46 <= cd.length;) {
    if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error(`bad central record at ${p}`);
    const n = cd.readUInt16LE(p + 28), extra = cd.readUInt16LE(p + 30), comment = cd.readUInt16LE(p + 32);
    recs.push({
      name: cd.subarray(p + 46, p + 46 + n).toString(),
      size: cd.readUInt32LE(p + 20),
      off: cd.readUInt32LE(p + 42),
      extra: cd.subarray(p + 46 + n, p + 46 + n + extra),
    });
    p += 46 + n + extra + comment;
  }
  if (recs.length !== 2) throw new Error(`central directory has ${recs.length} entries`);
  if (recs[0].name !== 'first.cia' || recs[1].name !== 'last.cia') throw new Error('names ' + recs.map((r) => r.name));
  if (recs[0].size !== 0xffffffff) throw new Error('first size is not the ZIP64 sentinel');
  if (recs[0].extra.readUInt16LE(0) !== 0x0001) throw new Error('no ZIP64 extra on the first entry');
  if (recs[0].extra.readBigUInt64LE(4) !== BigInt(HUGE)) throw new Error(`declared size ${recs[0].extra.readBigUInt64LE(4)}`);
  if (recs[1].off !== 0xffffffff) throw new Error('second offset is not the ZIP64 sentinel');
  if (recs[1].extra.readUInt16LE(0) !== 0x0001) throw new Error('no ZIP64 extra on the second entry');
  // first.cia local header: 30 + name(9) + ZIP64 extra(20); then its payload.
  const wantOffset = HUGE + 30 + 9 + 20;
  if (recs[1].extra.readBigUInt64LE(4) !== BigInt(wantOffset))
    throw new Error(`second offset ${recs[1].extra.readBigUInt64LE(4)}, want ${wantOffset}`);
});

// Below 4 GiB nothing about ZIP64 must leak in: every extractor, including old
// ones, reads a plain archive most reliably.
await t('bundle/plain-below-4g', async () => {
  const { zipChunks } = await import('./zipwrite.js');
  const chunks = [];
  for await (const chunk of zipChunks([{ name: 'a.cia', bytes: new Uint8Array(4096).fill(3) }])) chunks.push(chunk);
  const zip = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  const eocd = zip.subarray(zip.length - 22);
  if (eocd.readUInt32LE(0) !== 0x06054b50) throw new Error('no EOCD');
  if (eocd.readUInt16LE(8) !== 1 || eocd.readUInt16LE(10) !== 1) throw new Error('EOCD count is not 1');
  if (eocd.readUInt32LE(16) === 0xffffffff) throw new Error('EOCD offset is a ZIP64 sentinel');
  if (zip.readUInt32LE(zip.length - 42) === 0x07064b50) throw new Error('unexpected ZIP64 locator');
});

// #387: results live on disk, so a run is not bounded by the ~2 GiB of Blobs a
// page may hold. The fake below implements the OPFS contract the store needs —
// including a real WritableStream, because the store pipes the Blob into
// `createWritable()` and a plain object would throw and silently fall back to
// memory, leaving the disk path untested.
const memoryRoot = ({ writeDelayMs = 0, beforeWrite = null } = {}) => {
  const dirs = new Map();
  const dirAt = (path) => {
    if (!dirs.has(path)) dirs.set(path, { files: new Map(), gone: false });
    return dirs.get(path);
  };
  const root = {
    async getDirectoryHandle(path, { create } = {}) {
      const d = dirAt(path);
      if (!create && d.gone) throw new Error('NotFoundError');
      d.gone = false;
      return handle(path, d);
    },
    async removeEntry(path, { recursive } = {}) {
      if (!dirs.has(path)) throw new Error('NotFoundError');
      if (!recursive) throw new Error('not empty');
      // A real removeEntry invalidates the handle an in-flight write holds.
      for (const key of [...dirs.keys()]) {
        if (key === path || key.startsWith(path + '/')) { dirs.get(key).gone = true; }
      }
    },
  };
  const handle = (path, dir) => ({
    async getFileHandle(name, { create } = {}) {
      if (dir.gone) throw new Error(`NotFoundError: ${path}/${name} is gone`);
      if (!dir.files.has(name)) {
        if (!create) throw new Error('NotFoundError');
        dir.files.set(name, { chunks: [] });
      }
      const entry = dir.files.get(name);
      return {
        async createWritable() {
          entry.chunks = [];
          return new WritableStream({
            async write(chunk) {
              if (beforeWrite) await beforeWrite(chunk);
              if (writeDelayMs) await new Promise((r) => setTimeout(r, writeDelayMs));
              if (dir.gone) throw new Error(`NotFoundError: ${path}/${name} is gone`);
              entry.chunks.push(Uint8Array.from(chunk));
            },
          });
        },
        async getFile() {
          if (dir.gone) throw new Error(`NotFoundError: ${path}/${name} is gone`);
          const bytes = new Uint8Array(entry.chunks.reduce((n, c) => n + c.length, 0));
          let at = 0;
          for (const c of entry.chunks) { bytes.set(c, at); at += c.length; }
          return new File([bytes], name);
        },
      };
    },
  });
  return root;
};

await t('resultstore/keeps-every-result-on-disk', async () => {
  const { ResultStore } = await import('./resultstore.js');
  const root = memoryRoot();
  const store = new ResultStore({ root });
  await store.begin();
  if (store.mode !== 'disk') throw new Error('mode ' + store.mode);
  const payloads = [[1, 2, 3], [9, 9, 9, 9], [0xff]];
  for (let i = 0; i < payloads.length; i++) {
    const blob = new Blob([new Uint8Array(payloads[i])]);
    await store.put(i, blob, `game${i}.cia`);
  }
  await store.settled();
  // The disk path must have been used for every write, not the memory fallback.
  if (store.mode !== 'disk') throw new Error(`fell back to ${store.mode}`);
  for (let i = 0; i < payloads.length; i++) {
    const hit = store.get(i);
    if (!hit || hit.name !== `game${i}.cia`) throw new Error('missing ' + i);
    if (!(hit.file instanceof File)) throw new Error(`result ${i} is a ${hit.file?.constructor?.name}, not a File`);
    const bytes = new Uint8Array(await hit.file.arrayBuffer());
    if (bytes.join(',') !== payloads[i].join(',')) throw new Error(`payload ${i}: ${bytes.join(',')}`);
  }
  // Bundle order and names come from the stored files, not the request order.
  const entries = store.entries([2, 0]);
  if (entries.map((e) => e.name).join(',') !== 'game2.cia,game0.cia') throw new Error('entries ' + entries.map((e) => e.name));
  // A new run supersedes the old directory.
  await store.begin();
  await store.settled();
  if (store.get(0) !== null) throw new Error('old results survived begin()');
  if ((await entries[0].blob.arrayBuffer()).byteLength !== 1) throw new Error('old file lost its bytes');
  // …and the new run keeps writing to disk.
  await store.put(0, new Blob([new Uint8Array([5, 6])]), 'new.cia');
  await store.settled();
  if (store.mode !== 'disk') throw new Error(`second run fell back to ${store.mode}`);
  const fresh = new Uint8Array(await store.get(0).file.arrayBuffer());
  if (fresh.join(',') !== '5,6') throw new Error('second run payload ' + fresh.join(','));
});

// A result may arrive while the directory is still being prepared: both must
// wait, and the write must land in the new run's directory.
await t('resultstore/serializes-begin-and-put', async () => {
  const { ResultStore } = await import('./resultstore.js');
  const store = new ResultStore({ root: memoryRoot() });
  const opening = store.begin();
  const pending = store.put(0, new Blob([new Uint8Array([7, 7])]), 'fast.cia');
  await opening;
  await store.settled();
  const file = await pending;
  if (file.size !== 2) throw new Error('size ' + file.size);
  const hit = store.get(0);
  if (!hit) throw new Error('result lost');
  const bytes = new Uint8Array(await hit.file.arrayBuffer());
  if (bytes.join(',') !== '7,7') throw new Error('payload ' + bytes.join(','));
});

// A write left over from the previous run must not knock the new run off the
// disk: that would bring the 2 GiB Blob ceiling back for the rest of the run.
// The previous directory is really gone, so the stale write's own open fails —
// exactly what a removed OPFS directory does.
await t('resultstore/stale-write-keeps-the-new-run-on-disk', async () => {
  const { ResultStore } = await import('./resultstore.js');
  const store = new ResultStore({ root: memoryRoot({ writeDelayMs: 5 }) });
  await store.begin();
  const stale = store.put(0, new Blob([new Uint8Array(64).fill(1)]), 'old.cia');
  // Supersede while that write is mid-flight, then let the new run write.
  store.begin();
  const fresh = store.put(0, new Blob([new Uint8Array([4, 2])]), 'new.cia');
  const results = await Promise.allSettled([stale, fresh]);
  await store.settled();
  if (results[0].status !== 'fulfilled' || results[1].status !== 'fulfilled')
    throw new Error('a write rejected: ' + JSON.stringify(results.map((r) => r.reason?.message)));
  // The stale write landed in memory (its directory is gone), but the new run
  // must still be on disk, and its own result must be the one that is served.
  if (store.mode !== 'disk') throw new Error(`new run fell back to ${store.mode}`);
  const bytes = new Uint8Array(await store.get(0).file.arrayBuffer());
  if (bytes.join(',') !== '4,2') throw new Error('new run payload ' + bytes.join(','));
});

// #441: a write queued for the cancelled run must not follow begin() into the
// next run's directory, register itself, or cost the new run its disk backing.
// The new directory's writes fail, so a write that went through would demote it.
await t('resultstore/cancelled-run-write-stays-out-of-the-next-run', async () => {
  const { ResultStore } = await import('./resultstore.js');
  const root = {
    async getDirectoryHandle() {
      return {
        async getFileHandle() {
          return { async createWritable() { throw new Error('QuotaExceededError'); } };
        },
      };
    },
    async removeEntry() {},
  };
  const store = new ResultStore({ root });
  await store.begin(); // run 1
  const stale = store.put(0, new Blob([new Uint8Array([1])]), 'old.cia');
  await store.begin(); // run 2 starts before the queued write runs
  const file = await stale;
  await store.settled();
  if (store.get(0) !== null) throw new Error("cancelled run's write was registered");
  if (store.mode !== 'disk') throw new Error(`new run fell back to ${store.mode}`);
  if (file.size !== 1) throw new Error('stale put did not return the posted blob');
});

// #441: dispose() must invalidate a write that is already in flight, not just
// bump a counter on state; otherwise the result outlives the store.
await t('resultstore/dispose-drops-an-in-flight-write', async () => {
  const { ResultStore } = await import('./resultstore.js');
  let started;
  const startedP = new Promise((r) => { started = r; });
  let release;
  const hold = new Promise((r) => { release = r; });
  const store = new ResultStore({
    root: memoryRoot({ beforeWrite: async () => { started(); await hold; } }),
  });
  await store.begin();
  const pending = store.put(0, new Blob([new Uint8Array([8])]), 'late.cia');
  await startedP; // the write has reached the disk
  await store.dispose();
  release();
  await pending;
  await store.settled();
  if (store.get(0) !== null) throw new Error('a disposed store kept a result');
});

// No OPFS (private window, old browser, storage disabled) must degrade to the
// Blob the worker posted instead of failing the run.
await t('resultstore/falls-back-when-disk-is-gone', async () => {
  const { ResultStore } = await import('./resultstore.js');
  const root = {
    async getDirectoryHandle() { throw new Error('QuotaExceededError'); },
    async removeEntry() { throw new Error('NotFoundError'); },
  };
  const store = new ResultStore({ root });
  await store.begin();
  if (store.mode !== 'memory') throw new Error('mode ' + store.mode);
  const blob = new Blob([new Uint8Array([4, 5, 6])]);
  const file = await store.put(0, blob, 'x.cia');
  if (file.size !== 3) throw new Error('size ' + file.size);
  const bytes = new Uint8Array(await store.get(0).file.arrayBuffer());
  if (bytes.join(',') !== '4,5,6') throw new Error('payload ' + bytes.join(','));
  // A completely absent navigator.storage behaves the same way.
  const bare = new ResultStore({ root: {} });
  await bare.begin();
  if (bare.mode !== 'memory') throw new Error('bare mode ' + bare.mode);
});

await t('bundle/rejects-empty-duplicate-unsafe', async () => {
  const { zipBlob } = await import('./bundle.js');
  const one = () => new Uint8Array([1]);
  const err = async (fn) => { try { await fn(); } catch (e) { return String(e.message); } return ''; };
  if (!/at least one/.test(await err(() => zipBlob([])))) throw new Error('empty accepted');
  if (!/duplicate/.test(await err(() => zipBlob([{ name: 'x.cia', bytes: one() }, { name: 'x.cia', bytes: one() }]))))
    throw new Error('duplicate accepted');
  for (const name of ['', '../x.cia', '/abs.cia', 'a/../b.cia', 'a\\b.cia', 'a//b.cia', 'dir/', 'bad\u0000.cia']) {
    if (!/name/.test(await err(() => zipBlob([{ name, bytes: one() }]))))
      throw new Error('unsafe name accepted: ' + JSON.stringify(name));
  }
  if (!/Blob/.test(await err(() => zipBlob([{ name: 'x.cia', bytes: [1, 2] }]))))
    throw new Error('non-byte payload accepted');
});

// #387: a Blob is streamed, never copied whole: the writer reads every chunk
// twice (CRC, then payload) and reports progress over the real byte count.
await t('bundle/streams-a-blob-twice', async () => {
  const { zipChunks } = await import('./zipwrite.js');
  const payload = new Uint8Array(300_000);
  for (let i = 0; i < payload.length; i++) payload[i] = (i * 91) & 0xff;
  let reads = 0;
  const source = {
    size: payload.length,
    stream() {
      reads++;
      return new Blob([payload]).stream();
    },
  };
  const progress = [];
  const chunks = [];
  for await (const chunk of zipChunks([{ name: 'game.cia', source }], {
    chunkSize: 64 * 1024,
    onProgress: (done, total) => progress.push([done, total]),
  })) chunks.push(chunk);
  if (reads !== 2) throw new Error(`streamed ${reads} times, want 2 (CRC then payload)`);
  const zip = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  // The stored payload must be present verbatim (level 0, no deflate).
  if (zip.indexOf(Buffer.from(payload.subarray(0, 64))) < 0) throw new Error('payload not stored as-is');
  const last = progress.at(-1);
  if (last[0] !== payload.length || last[1] !== payload.length) throw new Error('progress ' + JSON.stringify(last));
  for (let i = 1; i < progress.length; i++)
    if (progress[i][0] < progress[i - 1][0]) throw new Error('progress went backwards');
});

// Firefox and Safari have no save picker, so the bundle is split into complete
// ZIPs that each fit a Blob. Every part must be openable on its own.
await t('bundle/split-parts-are-complete-zips', async () => {
  const { splitPlan, partName, zipBlob } = await import('./bundle.js');
  const { unzipSync } = await import('./fflate.js');
  const entries = [1, 2, 3, 4].map((n) => ({ name: `g${n}.cia`, bytes: new Uint8Array(1000).fill(n) }));
  // Split by the writer's own per-entry estimate, so the test pins behaviour
  // rather than a byte count: two entries per part must fit the limit.
  const { entrySize } = await import('./zipwrite.js');
  const perEntry = entrySize(entries[0]);
  const plan = splitPlan(entries, perEntry * 2);
  if (plan.length !== 2) throw new Error('expected 2 parts, got ' + plan.length);
  if (plan.flatMap((p) => p.entries).length !== entries.length) throw new Error('entries lost while splitting');
  if (plan.some((p) => p.entries.length === 0)) throw new Error('empty part');
  const names = [];
  for (let i = 0; i < plan.length; i++) {
    const blob = await zipBlob(plan[i].entries, { chunkSize: 0 });
    const out = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const got = Object.keys(out);
    if (got.length !== plan[i].entries.length) throw new Error(`part ${i} has ${got.length} entries`);
    names.push(...got);
    const name = partName('neo3ds-batch-4games.zip', i, plan.length);
    if (!name.endsWith(`-part${i + 1}of${plan.length}.zip`)) throw new Error('part name ' + name);
  }
  if (names.join(',') !== 'g1.cia,g2.cia,g3.cia,g4.cia') throw new Error('order ' + names.join(','));
  // #387: writeZip is what the save-picker path calls. It must stream every chunk
// into the writable, close it, and report the byte count — nothing buffered.
await t('bundle/writeZip-streams-into-a-writable', async () => {
  const { writeZip } = await import('./bundle.js');
  const { unzipSync } = await import('./fflate.js');
  const a = new Uint8Array(50_000).fill(3);
  const b = new Uint8Array([9, 8, 7]);
  const chunks = [];
  let closed = false;
  const writable = {
    write: async (chunk) => { chunks.push(chunk); },
    close: async () => { closed = true; },
  };
  const written = await writeZip(writable, [{ name: 'a.cia', bytes: a }, { name: 'b.cia', bytes: b }]);
  if (!closed) throw new Error('writable not closed');
  if (written !== chunks.reduce((n, c) => n + c.length, 0)) throw new Error('reported size differs');
  const zip = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  if (zip.length !== written) throw new Error('archive size differs from the reported count');
  const out = unzipSync(new Uint8Array(zip));
  if (Object.keys(out).sort().join(',') !== 'a.cia,b.cia') throw new Error('names ' + Object.keys(out));
  if (out['a.cia'].length !== a.length || out['a.cia'][49_999] !== 3) throw new Error('a payload');
  if (out['b.cia'].join(',') !== '9,8,7') throw new Error('b payload');
});

// A write failure must surface, not be swallowed: the page needs to know so it
// can fall back or report it.
await t('bundle/writeZip-propagates-write-failure', async () => {
  const { writeZip } = await import('./bundle.js');
  let n = 0;
  const writable = {
    write: async () => { if (++n > 1) throw new Error('disk full'); },
    close: async () => { throw new Error('should not close after a failed write'); },
  };
  let message = '';
  try {
    await writeZip(writable, [{ name: 'big.cia', bytes: new Uint8Array(200_000) }]);
  } catch (e) { message = String(e.message); }
  if (!/disk full/.test(message)) throw new Error('failure lost: ' + JSON.stringify(message));
});


  const solo = splitPlan([{ name: 'huge.cia', bytes: new Uint8Array(0x300000) }], 1024);
  if (solo.length !== 1 || solo[0].entries.length !== 1) throw new Error('oversized entry dropped');
});

// Duplicate result names (same zip dropped twice) must still bundle: the page
// asks for " (2)"-style unique entry names before zipping.
await t('bundle/unique-entry-names', async () => {
  const { uniqueEntryName } = await import('./bundle.js');
  const used = new Set();
  const seq = [
    ['a.cia', 'a.cia'],
    ['a.cia', 'a (2).cia'],
    ['a.cia', 'a (3).cia'],
    ['noext', 'noext'],
    ['noext', 'noext (2)'],
    ['dir/x.neo3ds', 'dir/x.neo3ds'],
  ];
  for (const [input, want] of seq) {
    const got = uniqueEntryName(input, used);
    if (got !== want) throw new Error(`${input} -> ${got}, want ${want}`);
  }
});

// Producer contract: every frac the worker posts must already lie inside its
// stage window, otherwise stageFraction clamps it and the overall bar jumps.
// (Regression: the launcher path used art 0.1 / cia 0.5, clamped to 70%/85%.)
await t('progress/producer-fracs-stay-in-stage', async () => {
  const { STAGES, stageFraction } = await import('./progress.js');
  const producers = [
    ['load', 0], ['load', 0.05],
    ['romfs', 0.1], ['romfs', 0.65],
    ['art', 0.7], ['art', 0.75],
    ['cia', 0.85], ['cia', 0.9], ['cia', 0.92],
  ];
  for (const [step, frac] of producers) {
    const [lo, hi] = STAGES[step];
    if (frac < lo || frac > hi) throw new Error(`${step} ${frac} outside [${lo},${hi}]`);
    if (stageFraction(step, frac) !== frac) throw new Error(`${step} ${frac} was clamped`);
  }
});

// ── #125/#175 web analytics contract (pure, DOM-free) ─────────────────────
// Only these five events may leave the page. The test pins names, property
// keys and the values; a zip file name must always collapse to 'unknown' and
// the batch size and failure reason stay inside the existing property values.
await t('analytics/event-payloads', async () => {
  const { startEvent, doneEvent, failEvent, saveEvent, submitEvent } = await import('./analytics.js');
  const same = (got, want, tag) => {
    if (JSON.stringify(got) !== JSON.stringify(want))
      throw new Error(`${tag}: ${JSON.stringify(got)} != ${JSON.stringify(want)}`);
  };
  same(startEvent('cia'), { name: 'convert_start', data: { mode: 'cia' } }, 'cia');
  same(startEvent('pack'), { name: 'convert_start', data: { mode: 'pack' } }, 'pack');
  same(startEvent('launcher'), { name: 'convert_start', data: { mode: 'launcher' } }, 'launcher');
  same(startEvent('pack', true, 2), { name: 'convert_start', data: { mode: 'batch:2' } }, 'batch 2');
  same(startEvent('pack', true, 5), { name: 'convert_start', data: { mode: 'batch:3-5' } }, 'batch 5');
  same(startEvent('pack', true, 6), { name: 'convert_start', data: { mode: 'batch:6+' } }, 'batch 6');
  same(startEvent('bogus'), { name: 'convert_start', data: { mode: 'cia' } }, 'unknown mode');
  same(doneEvent('kof98h'), { name: 'convert_done', data: { game: 'kof98h' } }, 'done');
  same(failEvent('kof98h', 'romfs'), { name: 'convert_fail', data: { game: 'kof98h', stage: 'romfs' } }, 'fail');
  same(failEvent('kof98h', 'load', 'bios'), { name: 'convert_fail', data: { game: 'kof98h', stage: 'load/bios' } }, 'reason');
  same(failEvent('kof98h', 'romfs', 'oom'), { name: 'convert_fail', data: { game: 'kof98h', stage: 'romfs/oom' } }, 'oom');
  same(failEvent('svc', 'romfs', 'game-db'), { name: 'convert_fail', data: { game: 'svc', stage: 'romfs/game-db' } }, 'game-db');
  same(failEvent('kof98h', null, 'crash'), { name: 'convert_fail', data: { game: 'kof98h', stage: 'worker/crash' } }, 'crash');
  same(failEvent('kof98h', null), { name: 'convert_fail', data: { game: 'kof98h', stage: 'worker' } }, 'no stage');
  same(failEvent('kof98h', 'weird'), { name: 'convert_fail', data: { game: 'kof98h', stage: 'worker' } }, 'bad stage');
  same(failEvent('kof98h', 'load', 'not-a-code'), { name: 'convert_fail', data: { game: 'kof98h', stage: 'load' } }, 'bad reason');
  same(saveEvent('pack'), { name: 'convert_save', data: { mode: 'pack' } }, 'save pack');
  same(saveEvent('batch'), { name: 'convert_save', data: { mode: 'batch' } }, 'save batch');
  same(saveEvent('nonsense'), { name: 'convert_save', data: { mode: 'cia' } }, 'save fallback');
  same(submitEvent(), { name: 'feedback_submit', data: {} }, 'feedback submit');
});

await t('analytics/game-name-never-is-a-zip-file', async () => {
  const { gameSet } = await import('./analytics.js');
  for (const value of ['kof98h', 'mslug', 's1945p', 'a'.repeat(40), 'kof98_h']) {
    if (gameSet(value) !== value) throw new Error(`rejected catalog name ${value}`);
  }
  for (const value of ['KOF98H', 'kof98h.zip', 'KOF98H.ZIP', 'kof 98', 'kof-98', 'a'.repeat(41),
    '../kof98h', 'kof98h\n', '', null, undefined, 98]) {
    if (gameSet(value) !== 'unknown') throw new Error(`leaked ${JSON.stringify(value)}`);
  }
});

// ── #326 failure messages: two plain sentences, catalog name only ─────────
await t('messages/every-code-has-cause-and-action-ko-en', async () => {
  const { MESSAGE_CODES, failureMessage } = await import('./messages.js');
  const marks = (text) => (text.match(/[.!?]/g) ?? []).length;
  for (const lang of ['ko', 'en']) {
    for (const code of MESSAGE_CODES) {
      const text = failureMessage(code, { set: 'kof98h', lang });
      if (!text || text.length < 20) throw new Error(`${lang}/${code}: empty`);
      if (marks(text) < 2) throw new Error(`${lang}/${code}: not two sentences: ${text}`);
    }
  }
});

await t('messages/never-uses-the-user-zip-name', async () => {
  const { failureMessage, catalogName } = await import('./messages.js');
  if (catalogName('kof98h') !== 'kof98h') throw new Error('catalog name rejected');
  if (catalogName('My Game (1).zip') !== 'game') throw new Error('user zip name accepted');
  for (const lang of ['ko', 'en']) {
    const text = failureMessage('zip-corrupt', { set: 'My Game (1).zip', lang });
    if (/My Game|\.zip/i.test(text)) throw new Error(`leaked: ${text}`);
    if (!text.includes('game')) throw new Error(`missing generic name: ${text}`);
  }
});

// #339: at most four chips plus a count, an optional parent romset, and no CRC
// number in plain words.
await t('messages/chips-parent-and-version-are-plain', async () => {
  const { failureMessage } = await import('./messages.js');
  const chips = ['242-m1.m1', '242-p1.p1', '242-c1.c1', '242-c2.c2', '242-c3.c3', '242-c4.c4'];
  const ko = failureMessage('missing', { set: 'kof98h', lang: 'ko', chips, parent: 'kof98' });
  const en = failureMessage('missing', { set: 'kof98h', lang: 'en', chips, parent: 'kof98' });
  if (!ko.includes('242-m1.m1, 242-p1.p1, 242-c1.c1, 242-c2.c2 외 2개')) throw new Error(ko);
  if (!ko.includes('kof98.zip(부모 롬셋)')) throw new Error(ko);
  if (!en.includes('242-m1.m1, 242-p1.p1, 242-c1.c1, 242-c2.c2 and 2 more')) throw new Error(en);
  if (!en.includes('kof98.zip (the parent romset)')) throw new Error(en);
  if (ko.includes('242-c3.c3') || en.includes('242-c3.c3')) throw new Error('chip cap missing');

  const koWrong = failureMessage('crc-mismatch', {
    set: 'kof98h', lang: 'ko', mismatch: ['242-pn1.p1'], versionMismatch: true,
  });
  const enWrong = failureMessage('crc-mismatch', {
    set: 'kof98h', lang: 'en', mismatch: ['242-pn1.p1'], versionMismatch: true, parent: 'kof98',
  });
  if (!/다른 버전/.test(koWrong) || !koWrong.includes('242-pn1.p1')) throw new Error(koWrong);
  if (!/different version/.test(enWrong) || !enWrong.includes('kof98.zip (the parent romset)')) throw new Error(enWrong);
  for (const text of [koWrong, enWrong]) {
    if (/[0-9a-f]{8}/i.test(text)) throw new Error('CRC leaked: ' + text);
  }
});

// #339: chips come only from the game DB. The pattern also drops uppercase,
// spaces, paths, and overlong names; a user zip name and parent never pass.
await t('messages/chip-names-are-guarded', async () => {
  const { failureMessage } = await import('./messages.js');
  const text = failureMessage('missing', {
    set: 'kof98h', lang: 'en',
    chips: ['242-p1.p1', '242-m1.m1', 'My Game (1).zip', 'UPPER.P1', 'has space.bin', 'a/b.bin', 'a'.repeat(25)],
    parent: 'My Parent.zip',
  });
  if (!text.includes('242-p1.p1') || !text.includes('242-m1.m1')) throw new Error(text);
  if (/My Game|UPPER|has space|a\/b|a{25}/.test(text)) throw new Error('bad name leaked: ' + text);
  if (text.includes('My Parent')) throw new Error('bad parent leaked: ' + text);
});

await t('messages/covers-analytics-buckets-and-subreasons', async () => {
  const { MESSAGE_CODES, failureMessage } = await import('./messages.js');
  const { REASONS } = await import('./analytics.js');
  const { ANALYTICS_FOLD } = await import('./errors.js');
  for (const code of REASONS) {
    if (!MESSAGE_CODES.includes(code)) throw new Error('bucket without words: ' + code);
  }
  for (const code of Object.keys(ANALYTICS_FOLD)) {
    if (!MESSAGE_CODES.includes(code)) throw new Error('subreason without words: ' + code);
  }
  for (const lang of ['ko', 'en']) {
    for (const code of MESSAGE_CODES) {
      if (code === 'unknown') continue;
      if (failureMessage(code, { lang }) === failureMessage('unknown', { lang })) {
        throw new Error(`${lang}/${code}: falls back silently`);
      }
    }
  }
});

await t('messages/unknown-fallback', async () => {
  const { failureMessage } = await import('./messages.js');
  for (const lang of ['ko', 'en']) {
    const text = failureMessage('not-a-code', { lang });
    if (text !== failureMessage('unknown', { lang })) throw new Error(`${lang} fallback drift`);
  }
});

// #327: the batch alert passes only the catalog name and the code. A zip file
// name is not part of the input, so it cannot reach the role=alert text.
await t('messages/batch-alert-uses-catalog-names-and-plain-words', async () => {
  const { batchFailureText, failureMessage } = await import('./messages.js');
  const text = batchFailureText([
    { name: 'My Game (1).zip', set: 'kof98h', code: 'missing' },
    { name: 'secret.zip', set: null, code: null },
  ], { lang: 'ko' });
  if (/My Game|secret\.zip/i.test(text)) throw new Error('zip name leaked: ' + text);
  if (!text.includes('kof98h')) throw new Error('catalog name missing: ' + text);
  if (!text.includes(failureMessage('missing', { set: 'kof98h', lang: 'ko' })))
    throw new Error('plain cause/action missing: ' + text);
  if (!text.includes(failureMessage('unknown', { lang: 'ko' })))
    throw new Error('unknown guidance missing: ' + text);
  if (!text.includes('신고')) throw new Error('report guidance missing: ' + text);
  if (text.includes('game —')) throw new Error('invented catalog name: ' + text);
  const named = batchFailureText([{ set: 'kof98h', code: 'zip' }], { lang: 'en' });
  if ((named.match(/kof98h/g) ?? []).length !== 1)
    throw new Error('catalog name duplicated: ' + named);
});

await t('messages/batch-alert-caps-and-localizes', async () => {
  const { batchFailureText } = await import('./messages.js');
  const many = Array.from({ length: 5 }, () => ({ set: 'mslug', code: 'bios' }));
  const ko = batchFailureText(many, { lang: 'ko' });
  const en = batchFailureText(many, { lang: 'en' });
  if (!ko.includes('외 2개')) throw new Error('KO cap missing: ' + ko);
  if (!en.includes('2 more')) throw new Error('EN cap missing: ' + en);
  if (!en.includes('mslug')) throw new Error('catalog name missing: ' + en);
  if (batchFailureText([], { lang: 'en' }) !== '') throw new Error('empty summary should stay empty');
});

// Acceptance #327: oom/crash/wasm/image keep a retry step, and unknown points
// at the report path instead of a bare "failed".
await t('messages/retry-and-report-guidance', async () => {
  const { failureMessage } = await import('./messages.js');
  for (const lang of ['ko', 'en']) {
    for (const code of ['oom', 'crash', 'wasm', 'image']) {
      const text = failureMessage(code, { lang });
      if (!/(다시|새로고침|재지정)/.test(text) && !/(try again|reload|pick another)/i.test(text)) {
        throw new Error(`${lang}/${code}: no retry step: ${text}`);
      }
    }
    const unknown = failureMessage('unknown', { lang });
    if (!/(신고|send a report)/i.test(unknown)) throw new Error(`${lang}: no report guidance: ${unknown}`);
  }
});

await t('analytics/failure-subreasons-fold-into-existing-buckets', async () => {
  const { failEvent } = await import('./analytics.js');
  const stage = (code) => failEvent('kof98h', 'romfs', code).data.stage;
  const want = {
    'zip-corrupt': 'romfs/zip',
    'crc-mismatch': 'romfs/missing',
    'bios-read': 'romfs/bios',
    'game-db': 'romfs/game-db',
    // The unknown bucket stays visible (#326 review: it is not dropped).
    unknown: 'romfs/unknown',
  };
  for (const [code, expected] of Object.entries(want)) {
    if (stage(code) !== expected) throw new Error(`${code}: ${stage(code)} != ${expected}`);
  }
  if (stage(null) !== 'romfs') throw new Error('null code: ' + stage(null));
});

// ── #326 structured failure codes ──────────────────────────────────────────
await t('errors/coded-errors-keep-their-code', async () => {
  const { coded, reasonCode } = await import('./errors.js');
  const e = coded('zip-corrupt', 'bad entry');
  if (e.message !== 'bad entry' || e.code !== 'zip-corrupt') throw new Error(JSON.stringify({ m: e.message, c: e.code }));
  if (reasonCode(e) !== 'zip-corrupt') throw new Error('reason lost: ' + reasonCode(e));
});

await t('errors/pickGame-keeps-oom-but-labels-unknown-as-zip', async () => {
  const { coded, reasonCode, pickFailureCode } = await import('./errors.js');
  if (reasonCode(new Error('out of memory')) !== 'oom') throw new Error('oom not detected');
  if (reasonCode(new Error('boom')) !== 'unknown') throw new Error('unknown fallback');
  if (pickFailureCode(new Error('out of memory')) !== 'oom') throw new Error('oom masked as zip');
  if (pickFailureCode(coded('zip-corrupt', 'x')) !== 'zip-corrupt') throw new Error('coded reason lost');
  if (pickFailureCode(new Error('boom')) !== 'zip') throw new Error('uncoded pickGame failure should be zip');
});

// #341: a large allocation helper must reject a bad size without pretending it
// is an OOM. The allocation-failure branch is not exercised (it would need real
// memory pressure).
await t('errors/allocBytes-returns-bytes-and-rejects-bad-sizes', async () => {
  const { allocBytes } = await import('./errors.js');
  const buf = allocBytes(16);
  if (!(buf instanceof Uint8Array) || buf.length !== 16) throw new Error('allocation mismatch');
  for (const bad of [-1, 1.5, NaN, Infinity]) {
    let err = null;
    try { allocBytes(bad); } catch (e) { err = e; }
    if (!(err instanceof RangeError)) throw new Error(`accepted size ${bad}`);
  }
});

// ── #188/#189 anonymous report payload (pure) ─────────────────────────────
// A zip file name is download-only: it must never appear in the payload, in
// the log, or in an error message. Catalog names survive untouched.
await t('report/zip-names-never-leave-the-tab', async () => {
  const { buildReport } = await import('./report.js');
  const report = buildReport({
    type: 'convert-fail',
    summary: 'converted but hangs',
    log: '  1.2s #1 KOF98.ZIP [1/4] load\n  2.0s #1 kof98.zip ✗ bios\n  neogeo.zip ok\n  kof98h ok',
    error: 'kof98.zip: banner failed',
    sources: [{ name: 'KOF98.ZIP', set: 'kof98h' }],
  });
  for (const text of [report.log, report.error]) {
    if (/kof98\.zip/i.test(text)) throw new Error(`zip name leaked: ${text}`);
    if (/kof98hh/.test(text)) throw new Error(`double substitution: ${text}`);
  }
  if (!report.log.includes('kof98h')) throw new Error('catalog name lost: ' + report.log);
  if (report.log.includes('neogeo.zip')) throw new Error('BIOS zip name leaked: ' + report.log);
  if (!report.log.includes('BIOS')) throw new Error('BIOS marker lost: ' + report.log);
});

await t('report/batch-rows-keep-their-own-reason', async () => {
  const { buildReport, failuresFrom } = await import('./report.js');
  const rows = [
    { status: 'failed', title: 'A' },
    { status: 'done', title: 'B' },
    { status: 'failed', title: 'C' },
    { status: 'failed', title: 'D' },
  ];
  const sources = [
    { name: 'a.zip', set: 'mslug' },
    { name: 'b.zip', set: 'kof98h' },
    { name: 'c.zip', set: 'svc' },
    { name: 'd.zip', set: null },
  ];
  const info = new Map([
    [0, { code: 'bios', stage: 'load' }],
    [2, { code: 'oom', stage: 'romfs' }],
    [3, { code: 'crash', stage: 'worker' }],
  ]);
  const report = buildReport({
    type: 'convert-fail', summary: 'x',
    failures: failuresFrom(rows, sources, info),
  });
  const got = report.failures.map((f) => `${f.set ?? '-'}:${f.code ?? '-'}:${f.stage ?? '-'}`);
  const want = ['mslug:bios:load', 'svc:oom:romfs', '-:crash:worker'];
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(JSON.stringify(got));
  if (report.failures.some((f) => f.title === 'B')) throw new Error('done row leaked');
});

await t('report/version-falls-back-to-unknown', async () => {
  const { buildReport } = await import('./report.js');
  const report = buildReport({ type: 'other', summary: 'x' });
  if (report.version !== 'unknown') throw new Error('version ' + report.version);
});

await t('report/failure-rows-are-sanitized', async () => {
  const { buildReport } = await import('./report.js');
  const report = buildReport({
    type: 'convert-fail',
    summary: 'x',
    failures: [
      { set: 'kof98h', title: "KOF '98", code: 'bios', stage: 'load', name: 'kof98.zip' },
      { set: 'KOF98H', title: '', code: 'bad code', stage: 'load' },
      { name: 'only-zip.zip' },
    ],
  });
  if (report.failures.length !== 1) throw new Error('rows: ' + JSON.stringify(report.failures));
  const row = report.failures[0];
  if (row.set !== 'kof98h' || row.code !== 'bios' || row.stage !== 'load') throw new Error(JSON.stringify(row));
  if (JSON.stringify(report).includes('only-zip.zip')) throw new Error('zip name leaked');
});

await t('report/log-tail-is-bounded', async () => {
  const { buildReport, MAX_LOG_LINES } = await import('./report.js');
  const log = Array.from({ length: 500 }, (_, i) => `line ${i}`).join('\n');
  const report = buildReport({ type: 'site-bug', summary: 'x', log });
  const lines = report.log.split('\n');
  if (lines.length !== MAX_LOG_LINES) throw new Error('lines ' + lines.length);
  if (lines.at(-1) !== 'line 499') throw new Error('tail lost');
});

await t('report/payload-fits-the-worker-cap', async () => {
  const { buildReport, fitPayload, payloadBytes } = await import('./report.js');
  const log = Array.from({ length: 200 }, (_, i) => `${i} `.padEnd(400, 'x')).join('\n');
  const fitted = fitPayload(buildReport({ type: 'convert-fail', summary: 'x', log }));
  const bytes = payloadBytes(fitted);
  if (bytes > 64 * 1024) throw new Error('still ' + bytes);
  if (fitted.log.split('\n').at(-1).trim() === '') throw new Error('tail dropped the newest line');
});

// ── #202 BIOS profile in the report payload ──────────────────────────────
await t('report/bios-profile-survives', async () => {
  const { buildReport } = await import('./report.js');
  const bios = {
    present: true, error: null,
    aes: [{ name: 'neo-epo.bin', region: 'Europe/Asia' }],
    mvs: [{ name: 'sp-s2.sp1', region: 'Europe/Asia' }],
    sfix: 'missing', lo: 'ok',
  };
  const got = buildReport({ type: 'convert-fail', summary: 'x', bios }).bios;
  if (JSON.stringify(got) !== JSON.stringify(bios)) throw new Error(JSON.stringify(got));
});

await t('report/bios-profile-drops-unknown-names-and-states', async () => {
  const { buildReport } = await import('./report.js');
  const report = buildReport({
    type: 'convert-fail', summary: 'x',
    bios: {
      present: true, error: null,
      aes: [{ name: 'kof98.zip', region: '<script>' }, { name: 'neo-epo.bin', region: 'Europe/Asia' }],
      mvs: Array.from({ length: 20 }, () => ({ name: 'sp-s2.sp1', region: 'Europe/Asia' })),
      sfix: 'weird', lo: 'missing', secret: 'drop me',
    },
  });
  const text = JSON.stringify(report);
  if (text.includes('kof98.zip') || text.includes('<script>') || text.includes('drop me'))
    throw new Error('unknown data leaked: ' + text);
  if (report.bios.aes.length !== 1 || report.bios.aes[0].name !== 'neo-epo.bin')
    throw new Error('aes: ' + JSON.stringify(report.bios.aes));
  if (report.bios.mvs.length !== 12) throw new Error('cap: ' + report.bios.mvs.length);
  if (report.bios.sfix !== 'missing') throw new Error('state: ' + report.bios.sfix);
});

await t('report/bios-classification-fields-survive', async () => {
  const { buildReport } = await import('./report.js');
  const bios = {
    present: true, error: null,
    aes: [{ name: 'neo-epo.bin', region: 'Europe/Asia' }],
    mvs: [],
    mismatch: [{ name: 'sp-s.sp1', region: 'Europe/Asia' }],
    sfix: 'mismatch', lo: 'missing', unknown: 2, unibios: true,
  };
  const got = buildReport({ type: 'convert-fail', summary: 'x', bios }).bios;
  if (JSON.stringify(got) !== JSON.stringify(bios)) throw new Error(JSON.stringify(got));
});

await t('report/bios-not-dropped-and-unreadable', async () => {
  const { buildReport } = await import('./report.js');
  const none = buildReport({ type: 'convert-fail', summary: 'x', bios: { present: false, extra: 1 } }).bios;
  if (JSON.stringify(none) !== JSON.stringify({ present: false })) throw new Error(JSON.stringify(none));
  const bad = buildReport({ type: 'convert-fail', summary: 'x', bios: { present: true, error: 'zip', aes: [{ name: 'neo-epo.bin', region: 'Europe/Asia' }] } }).bios;
  if (JSON.stringify(bad) !== JSON.stringify({ present: true, error: 'zip' })) throw new Error(JSON.stringify(bad));
});

await t('report/bios-profile-keeps-every-gamedb-chip-name', async () => {
  const { GameDb } = await import('./gamedb.js');
  const { buildReport } = await import('./report.js');
  const aes = GameDb.BIOS.map((f) => ({ name: f.name, region: 'Europe/Asia' }));
  const report = buildReport({
    type: 'convert-fail', summary: 'x',
    bios: { present: true, error: null, aes, mvs: [], sfix: 'ok', lo: 'ok' },
  });
  if (report.bios.aes.length !== GameDb.BIOS.length)
    throw new Error(`${report.bios.aes.length}/${GameDb.BIOS.length}`);
});

// #223: the tab and the worker must agree on what an in-game report may carry.
await t('report/ingame-fields-are-allow-listed', async () => {
  const { buildReport } = await import('./report.js');
  const keep = buildReport({
    type: 'ingame', summary: 'x', engine: 'v1.4.1', console: 'new-3ds',
    cfw: '  Luma   13.1.2 ', region: 'EU', mode: 'pack',
  });
  const kept = [keep.engine, keep.console, keep.cfw, keep.region, keep.mode];
  if (JSON.stringify(kept) !== JSON.stringify(['v1.4.1', 'new-3ds', 'Luma 13.1.2', 'EU', 'pack']))
    throw new Error('kept ' + JSON.stringify(kept));

  const drop = buildReport({
    type: 'ingame', summary: 'x', engine: 'v1.4.1; rm -rf', console: '3ds-xl',
    region: 'KR', mode: 'launcher',
  });
  if (drop.engine !== null || drop.console !== null || drop.region !== null)
    throw new Error('allow-list leak ' + JSON.stringify([drop.engine, drop.console, drop.region]));
  // `launcher` left the form but stays a valid converter mode (#228).
  if (drop.mode !== 'launcher') throw new Error('mode ' + drop.mode);

  const other = buildReport({ type: 'site-bug', summary: 'x', region: 'EU', console: 'new-3ds' });
  if ('region' in other || 'console' in other) throw new Error('execution fields leaked into site-bug');
});

process.exit(fail ? 1 : 0);
