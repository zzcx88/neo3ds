// MVP page logic (#33): zip drop -> worker conversion -> CIA download.
// #74: 2+ game zips get a preflight game list before conversion, then per-row
// status. The pure list/status rules live in vendor/conv/batch.js (Node-tested).
// #75: a single CIA run previews the auto icon/banner and allows image overrides.
// #76: in the multi-game CIA list, clicking a row opens that game's art editor;
// each row keeps its own icon/banner Files (batch.js) for its own CIA.
// #81: determinate recognition/overall bars, progress focus, one ZIP for all.
import {
  createBatch, markRunning, markPending, markDone, markFailed, progress as rowProgress, summary,
  displayOrder, elapsedText, setArt, artLabel, artPayload, poolSize, STATUS,
} from './vendor/conv/batch.js';
import {
  iconPng, bannerPng, ICON_SIZE, BANNER_W, BANNER_H,
} from './vendor/conv/art.js';
import { uniqueEntryName, splitPlan, partName, writeZip, zipBlob } from './vendor/conv/bundle.js';
import { stageFraction, batchFraction, percentText } from './vendor/conv/progress.js';
import { startEvent, doneEvent, failEvent, saveEvent, send as sendEvent } from './vendor/conv/analytics.js';
import { buildReport, failuresFrom, PENDING_KEY } from './vendor/conv/report.js';
import { batchFailureText, failureMessage } from './vendor/conv/messages.js';
import { results as resultStore } from './vendor/conv/resultstore.js';
import { resolveBios } from './vendor/conv/bioschoice.js';
import { biosGaps } from './vendor/conv/biosinfo.js';
import { uniqueZips } from './vendor/conv/zipset.js';

const $ = (id) => document.getElementById(id);
// #242: the launcher CIA is downloaded from download.html; old ?mode=launcher links land there.
if (new URLSearchParams(location.search).get('mode') === 'launcher') location.replace('download.html');
const logEl = $('gateLog'), pipe = $('gatePipe');
const isEn = () => document.documentElement.lang === 'en';
const t = (ko, en) => (isEn() ? en : ko);
// Worker reasons are fixed at preflight/run time, like log lines: send the
// language the page is in so a KO page gets KO reasons (#79).
const uiLang = () => (isEn() ? 'en' : 'ko');

/* ── #125/#175/#189 usage events: five events, all optional. A blocked Umami script
   or a throwing track() must leave the conversion untouched. ─────────────── */
function track(ev) {
  sendEvent(window.umami, ev);
}

function trackStart(mode, isBatch, count) {
  track(startEvent(mode, isBatch, count));
}

function trackDone(set) {
  track(doneEvent(set));
}

function trackFail(set, stage, code) {
  track(failEvent(set, stage, code));
}

// Fires on the download click, not when the file is built (#175).
function trackSave(mode) {
  if (mode) track(saveEvent(mode));
}

/* ── #188/#189 anonymous report: the form lives on the intro page. Before
   leaving this page, hand the failed run over in sessionStorage. report.js
   swaps every zip file name for its catalog name first, so only public names
   travel. */
const failInfo = new Map(); // batch row -> { code, stage }; row.step is cleared on fail
let singleFail = null; // { code, stage } for the single-game path
let lastErrorDetail = ''; // worker crash location, when the browser reports one
let failMessages = []; // raw failure texts for the report; the page shows plain words (#327)

// One row's public failure identity: a code for the wording/analytics and the
// catalog romset for the sentence. The user's zip name is never part of it.
// #339: the preflight row also carries the chips and parent romset the plain
// message may name; a runtime failure has no chip list of its own.
function failureAt(index) {
  const source = batchSource?.[index];
  return {
    code: failInfo.get(index)?.code ?? 'unknown',
    set: source?.set ?? null,
    missing: source?.missing ?? [],
    mismatch: source?.mismatch ?? [],
    parent: source?.parent ?? null,
    versionMismatch: source?.versionMismatch === true,
  };
}

// Map the row fields to the message options (#339).
function messageDetail(source) {
  return {
    chips: source?.missing ?? [],
    mismatch: source?.mismatch ?? [],
    parent: source?.parent ?? null,
    versionMismatch: source?.versionMismatch === true,
  };
}

function rememberFailure(message) {
  const text = String(message ?? '').trim();
  if (text) failMessages.push(text);
}

function reportFailures() {
  if (batch && batchStarted) return failuresFrom(batch, batchSource, failInfo);
  if (singleFail) return [{ set: singleRow?.set ?? null, title: singleRow?.title ?? null, ...singleFail }];
  return [];
}

// Preflight rows carry the zip name (page-only) and the catalog name (safe).
function reportSources() {
  if (batchSource) return batchSource.map((row) => ({ name: row.name, set: row.set }));
  if (singleRow) return [{ name: singleRow.name, set: singleRow.set }];
  // Launcher runs skip preflight, but the log still tags lines with zip names:
  // without this fallback those names would reach the public issue.
  return gameZips().map((file) => ({ name: file.name, set: null }));
}

// Runs on click, before the anchor navigates to the landing form.
function stashPending() {
  const failures = reportFailures();
  const log = logEl.textContent;
  // #327: the alert is plain words now, so the report carries every raw failure
  // text separately. buildReport's redactions() still strips user zip names.
  const error = [...new Set(failMessages), lastErrorDetail].filter(Boolean).join('\n\n');
  if (!failures.length && !log && !error) return;
  const partial = buildReport({
    type: 'convert-fail', summary: 'pending', mode: runMode(),
    failures, log, error, sources: reportSources(),
    // #202: only the profile that belongs to the files on screen right now.
    bios: checkFiles === files ? checkBios : null,
  });
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify({
      failures: partial.failures,
      log: partial.log,
      error: partial.error,
      mode: partial.mode,
      bios: partial.bios,
    }));
  } catch { /* storage can be blocked */ }
}

for (const id of ['gateReportJump', 'gateReportGo']) {
  $(id)?.addEventListener('click', stashPending);
}

/* ── Log (#152): one line per event, tagged so parallel workers stay readable.
   Format: `  1.2s #2 kof98.zip   [2/4] Compressing graphics` ─────────────── */
function stamp() {
  const s = runT0 ? (performance.now() - runT0) / 1000 : 0;
  return s.toFixed(1).padStart(5) + 's';
}

// Append a prepared line node and keep the log pinned to the bottom.
function appendLog(node) {
  logEl.append(node);
  logEl.scrollTop = logEl.scrollHeight;
}

function logEvent(tag, text, kind = '') {
  const line = document.createElement('span');
  line.className = 'log-line' + (kind ? ' ' + kind : '');
  const time = document.createElement('i');
  time.textContent = stamp() + ' ';
  line.append(time, document.createTextNode((tag ? tag.padEnd(18) : '') + text + '\n'));
  appendLog(line);
}

function gameTag(row) {
  const name = row >= 0 ? (batch?.[row]?.name ?? '') : (gameZips()[0]?.name ?? '');
  return (row >= 0 ? `#${row + 1} ` : '   ') + name;
}

function rowSecs(row) {
  const t0 = rowT0.get(row);
  return t0 ? ((performance.now() - t0) / 1000).toFixed(1) : '';
}

function logStage(row, step) {
  const i = PIPE_STEPS.indexOf(step);
  if (i < 0) return;
  logEvent(gameTag(row), `[${i + 1}/4] ${stepLabel(step)}`, 'step');
}

function logGameDone(row, name, mb, secs) {
  logEvent(gameTag(row), `✓ ${name} ${mb} MB, ${secs}s`, 'done');
}

// #418: an explicit System pick that neogeo.zip could not honour. The worker sends
// the fact (requested / built / missing chips), the page decides the words.
function logSystemOverride(row, system) {
  if (!system?.requested) return;
  logEvent(gameTag(row), t(
    `⚠ 시스템에서 ${system.requested}를 골랐지만 neogeo.zip에 ${system.requested} 바이오스가 없습니다 (${system.missing.join(' / ')}). ${system.built}로 변환했습니다.`,
    `⚠ System ${system.requested} was picked, but neogeo.zip has no ${system.requested} BIOS (${system.missing.join(' / ')}). Built for ${system.built}.`), 'warn');
}

function logGameFail(row, message, secs) {
  logEvent(gameTag(row), `✗ ${message}${secs ? `, ${secs}s` : ''}`, 'fail');
}

// #207: pack.js reports the BIOS choice and the start system as progress
// details. Keep them in the visible log once per game, next to the romset line.
const BIOS_LOG = /^(AES|MVS) BIOS:|^System:/;

function logBiosLine(row, detail) {
  const text = String(detail ?? '').trim();
  const meta = rowMeta.get(row);
  if (!meta || !BIOS_LOG.test(text)) return;
  meta.bios ??= new Set();
  if (meta.bios.has(text)) return;
  meta.bios.add(text);
  logEvent(gameTag(row), text, 'info');
}

let files = [];
let rejectedFiles = 0; // non-zip drops ignored by ingest (#79): say so instead of nothing
let duplicateFiles = 0; // same-name zips replaced by the last drop (#442): say so too
let folderDropped = false; // folder drops arrive with no File entries; explain instead of silence
let workers = [], queue = [], jobId = 0, running = false, batchT0 = 0;
let runT0 = 0; // #152: log timestamps are relative to the run start
let singleStep = null; // #152: one-game stage changes for the log
let singleStage = null; // #125: last progress message stage for convert_fail
const rowT0 = new Map(); // #152: batch row (-1 = single) -> start time
const rowMeta = new Map(); // #152: batch row (-1 = single) -> { romset, bios } once logged
const ciaSince = new Map(); // #340: batch row -> performance.now() when cia began
let singleCiaSince = null; // #340: one-game run's cia start
let ciaTimer = null; // #340: one shared 200ms ticker for every cia row
let checkCancel = null, preflightSeq = 0, checking = false, checkShape = false;
let checkRows = null, checkFiles = null, checkBios = null, checkError = '', checkProgress = null;
let singleRow = null; // #143: the one game's check row when there is no batch list
let batch = null, batchSource = null;
let resultOrder = null; // #338: display indexes after a normal batch end; `batch` keeps zip order
let batchStarted = false, readyIndexes = [];
let artEditor = null;
let runInputs = null; // #81: {files, mode} the current run started with
let resultMode = null; // #442: mode of the run whose result is on screen (runInputs dies at finish)
let artBusy = false; // a picture is being decoded/validated before it can be applied
let artTitle = null, artProblem = null;
let selectedIndex = -1; // #76 batch row currently shown in #gateArt (-1 = list)
const urls = new Set();
let overallView = null; // #81 {fraction, kind, index, ready, end} shown in #progress
let bundleBusy = false, bundleSeq = 0; // #81 "download all" ZIP
let bundleDone = 0; // #387 whole-bundle progress (0..1) while streaming
let runSeq = 0; // #387 a result landing after the next run started must not publish
let cancelled = false; // #387 the cancel button (not a finished run) drops late results
let dlMode = null; // #175 output mode behind the single download link

const drop = $('gateDrop'), input = $('gateZips'), runBtn = $('gateRun'), cancelBtn = $('gateCancel');
const batchPanel = $('gateBatchList'), batchRowsEl = $('gateBatchRows');
const batchCount = $('gateBatchCount'), batchMsg = $('gateBatchMsg'), batchSummary = $('gateBatchSummary');
const artPanel = $('gateArt'), artTitleEl = $('gateArtTitle'), artMsgEl = $('gateArtMsg');
const artBack = $('gateArtBack'), artLock = $('gateArtLock');
const rowEls = new Map(); // batch index -> { li, state, detail, link, art, index }
const recogBox = $('gateBatchProg'), recogBar = $('gateBatchProgBar');
const recogFill = $('gateBatchProgFill'), recogText = $('gateBatchProgText');
const overallBox = $('gateOverall'), overallBar = $('gateOverallBar');
const overallFill = $('gateOverallFill'), overallText = $('gateOverallText');
const dlAllBtn = $('gateBatchAll');
const progressSection = $('progress'), progressH2 = $('gateProgH2');

function currentMode() {
  return document.querySelector('input[name="gateMode"]:checked')?.value ?? 'cia';
}

// #442: the mode radios stay enabled during a run, so a click mid-conversion must
// not rename the result or change its guidance. The run's own mode wins.
function runMode() {
  return runInputs?.mode ?? resultMode ?? currentMode();
}

function gameZips() {
  return files.filter((f) => f.name.toLowerCase() !== 'neogeo.zip');
}

// Multi-game runs get the preflight list; single-game runs keep their old flow.
function wantsBatch() {
  return gameZips().length > 1;
}

/* ── ObjectURL bookkeeping (#74): every generated file URL is revoked when a
   new run starts, so repeated runs cannot leak blobs. ───────────────────── */
function makeUrl(bin) {
  const blob = bin instanceof Blob ? bin : new Blob([bin], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  urls.add(url);
  return url;
}

function revokeUrl(url) {
  if (url && urls.delete(url)) URL.revokeObjectURL(url);
}

// #387: a finished result goes to the disk store first; the link is published
// only once the bytes are readable. One game is in flight per worker, so the
// page never holds more than a few results in memory.
async function storeResult(index, blob, name) {
  const file = await resultStore.put(index, blob, name);
  return makeUrl(file);
}

// Waits for the store, then publishes the row's own link. A row that already
// failed, a run that was superseded or cancelled, and a superseded entry must
// not get a link; a URL that is not used is revoked on the spot.
//
// `running` is page-wide and `finish()` clears it in the same turn as the last
// game's publish, so it cannot stand in for "cancelled" here — that needs its
// own flag. `markDone` also refuses a row that is no longer running, and cancel
// marks its running rows pending.
function publishResult(row, blob, name, stats, run = runSeq) {
  void storeResult(row, blob, name).then((url) => {
    const rowModel = batch?.[row];
    const stale = run !== runSeq // a new run owns the store now
      || cancelled // a cancelled run has no live download surface
      || rowModel?.status !== STATUS.DONE
      || rowModel.result?.url;
    if (stale) { revokeUrl(url); return; }
    markDone(batch, row, { url, name, mb: stats.ciaMB });
    updateRow(row);
  }).catch((err) => {
    logEvent(gameTag(row), t(`[결과 저장 실패] ${err?.message ?? err}`,
      `[result save failed] ${err?.message ?? err}`), 'fail');
  });
}

// #81/#387: a bundle is written straight to the picker or clicked immediately,
// so there is no long-lived ZIP URL to track. A build still running when the run
// changes must not write anything, hence the generation counter.
function cancelBundle() {
  bundleSeq++;
  bundleBusy = false;
  bundleDone = 0;
}

function clearSingleLink() {
  const dl = $('gateDl');
  if (dl.dataset.url) { revokeUrl(dl.dataset.url); delete dl.dataset.url; }
  dlMode = null;
  dl.removeAttribute('href');
  dl.classList.add('hidden');
  paintResult();
}

function revokeAllUrls() {
  cancelBundle();
  for (const url of urls) URL.revokeObjectURL(url);
  urls.clear();
  clearSingleLink();
  paintBatchAll();
}

/* ── #75 single-game art preview / override ───────────────────────────────
   The editor is a small factory so #76 can mount the same two-row UI on a
   batch row: renderArtEditor(container, { title, art, onChange }). It draws
   the exact PNG bytes the worker passes to bannertool (single-IDAT merge). */
const ART_ROWS = {
  icon: { w: ICON_SIZE, h: ICON_SIZE, ko: '아이콘', en: 'Icon' },
  banner: { w: BANNER_W, h: BANNER_H, ko: '배너', en: 'Banner' },
};
const artEditors = new WeakMap();

function renderArtEditor(container, { title = '', art = null, onChange = null, locked, onBusy = null } = {}) {
  let ed = artEditors.get(container);
  if (!ed) {
    ed = createArtEditor(container, { onBusy });
    artEditors.set(container, ed);
  }
  ed.configure({ title, art, onChange, locked });
  return ed;
}

function createArtEditor(container, { onBusy = null } = {}) {
  const keys = Object.keys(ART_ROWS);
  const slots = {};
  const state = {
    title: '', icon: null, banner: null, onChange: null, locked: false, busy: false,
    gen: 0, onBusy, urls: { icon: null, banner: null },
  };

  for (const key of keys) {
    const row = container.querySelector(`[data-art="${key}"]`);
    if (!row) continue;
    const slot = {
      img: row.querySelector('.art-img'),
      input: row.querySelector('[data-art-file]'),
      pick: row.querySelector('[data-art-pick]'),
      clear: row.querySelector('[data-art-clear]'),
      note: row.querySelector('[data-art-note]'),
      token: 0,
      error: null,
    };
    slots[key] = slot;
    slot.pick?.addEventListener('click', () => slot.input?.click());
    slot.input?.addEventListener('change', () => {
      const file = slot.input.files?.[0] ?? null;
      slot.input.value = ''; // picking the same file again still fires change
      if (file) void choose(key, file);
    });
    slot.clear?.addEventListener('click', () => void choose(key, null));
  }

  function altText(key) {
    const { w, h, ko, en } = ART_ROWS[key];
    return t(`${ko} 미리보기 (${w}×${h})`, `${en} preview (${w}×${h})`);
  }

  function refreshNotes() {
    for (const key of keys) {
      const s = slots[key];
      if (!s) continue;
      s.note.classList.toggle('err', !!s.error);
      if (s.error) s.note.textContent = t(`이미지를 읽을 수 없습니다: ${s.error}`, `Cannot read image: ${s.error}`);
      else if (state[key]) s.note.textContent = t('직접 지정', 'Custom image');
      else s.note.textContent = state.title ? t('자동 생성', 'Automatic') : '';
    }
  }

  function setEnabled() {
    for (const key of keys) {
      const s = slots[key];
      if (!s) continue;
      const off = state.locked || state.busy || !state.title;
      s.pick.disabled = off;
      s.clear.disabled = off;
    }
  }

  function showPreview(key, bytes) {
    const s = slots[key];
    const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    if (state.urls[key]) URL.revokeObjectURL(state.urls[key]);
    state.urls[key] = url;
    s.img.src = url;
    s.img.alt = altText(key);
  }

  function clearPreview(key) {
    const s = slots[key];
    if (!s) return;
    s.token++;
    if (state.urls[key]) { URL.revokeObjectURL(state.urls[key]); state.urls[key] = null; }
    s.img.removeAttribute('src');
    s.img.alt = '';
  }

  async function draw(key) {
    const s = slots[key];
    if (!s || !state.title) return;
    const token = ++s.token;
    try {
      let bytes;
      if (state[key]) {
        const bmp = await createImageBitmap(state[key]);
        try {
          bytes = key === 'icon' ? await iconPng(state.title, bmp) : await bannerPng(state.title, bmp);
        } finally { bmp.close?.(); }
      } else {
        bytes = key === 'icon' ? await iconPng(state.title) : await bannerPng(state.title);
      }
      if (token === s.token) showPreview(key, bytes);
    } catch {
      if (token !== s.token) return;
      const file = state[key];
      state[key] = null;
      s.error = file?.name ?? null;
      refreshNotes();
      if (file) void draw(key); // fall back to the automatic picture
    }
  }

  async function choose(key, file) {
    const s = slots[key];
    if (!s || !state.title || state.locked || state.busy) return;
    const gen = state.gen;
    state.busy = true;
    setEnabled();
    state.onBusy?.(true);
    try {
      if (!file) {
        if (gen !== state.gen) return;
        state[key] = null;
        s.error = null;
        refreshNotes();
        state.onChange?.(selectedFiles());
        await draw(key);
        return;
      }
      let ok = false;
      try {
        const bmp = await createImageBitmap(file);
        ok = bmp.width > 0 && bmp.height > 0;
        bmp.close?.();
      } catch { ok = false; }
      // The editor can be re-pointed at another row while the decode runs:
      // drop the stale pick instead of applying it to the new row (#76 review).
      if (gen !== state.gen) return;
      if (ok) { state[key] = file; s.error = null; }
      else { state[key] = null; s.error = file.name; }
      refreshNotes();
      state.onChange?.(selectedFiles());
      await draw(key); // rejected image: redraw the automatic picture
    } finally {
      state.busy = false;
      setEnabled();
      state.onBusy?.(false);
    }
  }

  function selectedFiles() {
    return { icon: state.icon ?? null, banner: state.banner ?? null };
  }

  return {
    // Configure the one editor for whichever game is shown. `art` is applied
    // in the same pass as `title` (#75 review: setting art then changing the
    // title used to clear it), so switching rows redraws once with that row's
    // Files. `locked` disables both pickers while a conversion is running.
    configure({ title = '', art = null, onChange = null, locked = state.locked } = {}) {
      const next = title ?? '';
      const nextIcon = art?.icon ?? null;
      const nextBanner = art?.banner ?? null;
      const changed = next !== state.title || nextIcon !== state.icon || nextBanner !== state.banner;
      state.gen++; // invalidate any picture still decoding for the old row
      state.title = next;
      state.icon = nextIcon;
      state.banner = nextBanner;
      state.onChange = onChange ?? null;
      state.locked = !!locked;
      setEnabled();
      if (changed) {
        for (const key of keys) {
          if (!slots[key]) continue;
          slots[key].error = null;
          clearPreview(key);
        }
      }
      refreshNotes();
      if (changed && state.title) for (const key of keys) void draw(key);
    },
    setLocked(locked) {
      state.locked = !!locked;
      setEnabled();
    },
    refresh() {
      refreshNotes();
      for (const key of keys) if (slots[key] && state.urls[key]) slots[key].img.alt = altText(key);
    },
    getFiles: selectedFiles,
  };
}

function artEligible() {
  return currentMode() === 'cia' && gameZips().length === 1;
}

// Multi-game CIA list only: pack output has no icon/banner to edit.
function batchArtEligible() {
  return currentMode() === 'cia' && wantsBatch();
}

function artProblemText() {
  if (!artProblem) return '';
  if (artProblem.kind === 'unknown') return t('게임을 인식하지 못해 아이콘/배너 미리보기를 만들 수 없습니다.',
    'The game was not recognized, so the icon and banner preview cannot be built.');
  if (artProblem.kind === 'blocked') return t(`변환할 수 없습니다: ${artProblem.detail}`,
    `Cannot convert: ${artProblem.detail}`);
  if (artProblem.kind === 'preview') return t('아이콘/배너 미리보기를 만들지 못했습니다.',
    'Could not build the icon and banner preview.');
  if (artProblem.kind === 'raw') return artProblem.detail ?? '';
  return t(`아이콘/배너 확인 실패: ${artProblem.detail}`, `Icon and banner check failed: ${artProblem.detail}`);
}

function renderArtMsg(text = artProblemText()) {
  artMsgEl.textContent = text;
  artMsgEl.classList.toggle('hidden', !text);
}

/* ── #76 per-game art panel (one row at a time) ─────────────────────────── */
function artBadgeText(label) {
  if (label === 'icon+banner') return t('아이콘/배너 지정', 'Custom icon and banner');
  if (label === 'icon') return t('아이콘 지정', 'Custom icon');
  return t('배너 지정', 'Custom banner');
}

function canEditRow(row) {
  return batchArtEligible() && !!row?.ok && !running && !artBusy;
}

// A pick is decoded/validated off the main flow: keep Run and row switching
// inert until it lands, so a conversion cannot start with stale art.
function handleArtBusy(busy) {
  artBusy = !!busy;
  refreshRun();
  refreshArtLock();
}

function refreshArtLock() {
  const locked = running || artBusy;
  artLock.classList.toggle('hidden', !(locked && !artPanel.classList.contains('hidden')));
  artEditor.setLocked(locked);
}

function hideArtPanel() {
  artPanel.classList.add('hidden');
  artBack.classList.add('hidden');
  artLock.classList.add('hidden');
  artTitleEl.textContent = '';
}

function paintSelection() {
  for (const [i, host] of rowEls) {
    const selected = i === selectedIndex;
    host.li.dataset.selected = String(selected);
    if (host.li.getAttribute('role') === 'button') host.li.setAttribute('aria-pressed', String(selected));
  }
}

function showRowArt(index) {
  const row = batch?.[index];
  if (!row?.ok) return;
  artPanel.classList.remove('hidden');
  artBack.classList.remove('hidden');
  artTitleEl.textContent = row.title ?? '';
  artProblem = null;
  renderArtMsg();
  artEditor.configure({
    title: row.title ?? '',
    art: artPayload(row),
    locked: running,
    onChange: (chosen) => {
      if (index !== selectedIndex || running) return;
      setArt(batch, index, chosen);
      updateRow(index);
      paintSelection();
    },
  });
  refreshArtLock();
}

function selectRow(index) {
  if (!canEditRow(batch?.[index])) return;
  selectedIndex = index;
  paintSelection();
  showRowArt(index);
  artPanel.scrollIntoView?.({ block: 'nearest' });
}

function closeRowArt({ focus = false } = {}) {
  const prev = selectedIndex;
  selectedIndex = -1;
  paintSelection();
  hideArtPanel();
  artProblem = null;
  artEditor.configure({ title: '', art: null, locked: true, onChange: null });
  renderArtMsg();
  if (focus && prev >= 0) rowEls.get(prev)?.li.focus({ preventScroll: true });
}

// #143: the single-game panel reads the shared romset check, so the form,
// the list and the art preview cannot disagree about the same zip.
function singleArtState() {
  const row = singleRow;
  artTitle = row?.title ?? null;
  if (checking) artProblem = null;
  else if (checkError) artProblem = { kind: 'raw', detail: checkError };
  else if (!row || !row.title) artProblem = { kind: 'unknown' };
  else if (!row.ok) {
    artProblem = {
      kind: 'blocked',
      detail: failureMessage(row.code ?? 'unknown', { set: row.set ?? null, lang: uiLang() }),
    };
  } else artProblem = null;
}

// Single CIA: the panel shows the one game directly. Multi-game CIA: it shows
// the selected row (one at a time). Pack never shows it.
function syncArt() {
  if (artEligible()) {
    artPanel.classList.remove('hidden');
    artBack.classList.add('hidden');
    singleArtState();
    artTitleEl.textContent = artTitle ?? '';
    artEditor.configure({ title: artTitle ?? '', art: null, locked: running, onChange: null });
    if (checking) {
      const p = checkProgress;
      renderArtMsg(p && p.total
        ? t(`게임 이름 확인 중… (${p.done}/${p.total})`, `Checking the game title… (${p.done}/${p.total})`)
        : t('게임 이름을 확인하는 중…', 'Checking the game title…'));
    } else {
      renderArtMsg();
    }
    refreshArtLock();
    return;
  }
  if (batchArtEligible() && selectedIndex >= 0 && batch?.[selectedIndex]?.ok) {
    showRowArt(selectedIndex);
    return;
  }
  if (selectedIndex >= 0) { selectedIndex = -1; paintSelection(); }
  hideArtPanel();
  artTitle = null; artProblem = null;
  artEditor.configure({ title: '', art: null, locked: true, onChange: null });
  renderArtMsg();
}

artEditor = renderArtEditor(artPanel, { title: '', art: null, onChange: null, locked: true, onBusy: handleArtBusy });
artBack.addEventListener('click', () => { if (!artBusy) closeRowArt({ focus: true }); });

/* ── #81 recognition bar (done/total game zips) ────────────────────────── */
function paintPreflightProgress() {
  const total = Math.max(0, checkProgress?.total ?? 0);
  const done = Math.max(0, Math.min(checkProgress?.done ?? 0, total));
  const show = checking && total > 0;
  recogBox.classList.toggle('hidden', !show);
  const pct = show && total ? Math.round((done / total) * 100) : 0;
  recogFill.style.width = `${pct}%`;
  recogBar.setAttribute('aria-valuemax', String(show ? total : 0));
  recogBar.setAttribute('aria-valuenow', String(show ? done : 0));
  const label = show ? t(`인식 중 ${done}/${total}`, `Checking ${done}/${total}`) : '';
  if (show) recogText.textContent = label;
  recogBar.setAttribute('aria-valuetext', label);
}

/* ── Preflight worker protocol (batch list #74 + single title #75) ─────── */
// One helper for both callers: hand it files, get rows or a typed error back.
// The returned function cancels the request (worker terminated, no callback).
// #81: interleaved preflight-progress messages feed onProgress without ending
// the request (the final preflight/error payload still stops it).
function runPreflight(fileList, { onRows, onError, onProgress } = {}) {
  const id = ++preflightSeq;
  const w = new Worker(new URL('./vendor/conv/worker.js', import.meta.url), { type: 'module' });
  let done = false;
  const stop = () => {
    if (done) return false;
    done = true;
    w.terminate();
    return true;
  };
  w.onerror = (e) => {
    if (!stop()) return;
    onError?.(e.message || 'worker error', 'worker');
  };
  w.onmessage = (e) => {
    const m = e.data;
    if (done || m.id !== id) return;
    if (m.type === 'preflight-progress') {
      onProgress?.(m.done, m.total, m.name);
      return;
    }
    stop();
    if (m.type === 'preflight') onRows?.(Array.isArray(m.rows) ? m.rows : [], m.bios ?? null);
    else if (m.type === 'error') onError?.(m.message, 'error');
    else onError?.(m.type, 'unexpected');
  };
  w.postMessage({ id, type: 'preflight', files: fileList, lang: uiLang() });
  return stop;
}

function stopCheck() {
  if (checkCancel) { checkCancel(); checkCancel = null; }
  checking = false;
  checkProgress = null;
}

function resetCheckModel() {
  cancelBundle();
  if (batch) for (const row of batch) if (row.result?.url) revokeUrl(row.result.url);
  batch = null; batchSource = null; singleRow = null;
  batchStarted = false; readyIndexes = [];
  selectedIndex = -1;
  checkRows = null; checkFiles = null; checkBios = null; checkError = ''; checkShape = false;
}

// #143: every mode that converts a game gets the same romset check, including
// a single game or a one-game pack. The batch list is only one place it shows.
function needsCheck() {
  return gameZips().length > 0;
}

function startCheck() {
  stopCheck();
  resetCheckModel();
  checking = true;
  checkFiles = files;
  checkProgress = { done: 0, total: gameZips().length };
  renderBatch();
  syncArt();
  refreshRun();
  checkCancel = runPreflight(files, {
    onProgress(done, total) {
      checkProgress = { done, total };
      paintBatchHeader();
      if (artEligible()) syncArt();
    },
    onRows(rows, bios) {
      checking = false;
      checkProgress = null;
      checkRows = rows;
      checkBios = bios ?? null;
      checkShape = wantsBatch();
      batchSource = rows;
      batch = checkShape ? createBatch(rows) : null;
      singleRow = checkShape ? null : (rows[0] ?? null);
      renderBatch();
      syncArt();
      refreshRun();
    },
    onError(message, kind) {
      checking = false;
      checkProgress = null;
      checkError = kind === 'worker'
        ? t(`롬셋을 확인하지 못했습니다 (${message})`, `Could not check the romset (${message})`)
        : kind === 'error'
          ? t(`롬셋 확인 실패: ${message}`, `Romset check failed: ${message}`)
          : t(`알 수 없는 응답: ${message}`, `Unexpected response: ${message}`);
      renderBatch();
      syncArt();
      refreshRun();
    },
  });
}

// Called when the dropped files or the output mode change (never mid-run).
function syncCheck() {
  if (running) return;
  if (!needsCheck()) { stopCheck(); resetCheckModel(); renderBatch(); return; }
  if (checking && checkFiles === files) { renderBatch(); return; }
  if (checkRows && checkFiles === files && !checkError && checkShape === wantsBatch()) { renderBatch(); return; }
  startCheck();
}

// One entry point for every files/mode/finish change: the list, the art panel
// and the run button must agree on whether they are visible and usable.
function syncOutput() {
  $('gateLauncherHint').classList.toggle('hidden', currentMode() !== 'pack');
  syncCheck();
  syncArt();
}

/* ── Rendering the list / per-row status ───────────────────────────────── */
function stepLabel(step) {
  if (step === 'load') return t('롬셋 확인', 'Checking romset');
  if (step === 'romfs') return t('그래픽 압축', 'Compressing graphics');
  if (step === 'art') return t('아이콘/배너', 'Icon and banner');
  if (step === 'cia') return t('결과물 묶기', 'Packing the output');
  return step ?? '';
}

function statusLabel(row) {
  if (row.status === STATUS.BLOCKED) return t('변환 불가', 'Unsupported');
  if (row.status === STATUS.RUNNING) return t('변환 중', 'Converting');
  if (row.status === STATUS.DONE) return t('완료', 'Done');
  if (row.status === STATUS.FAILED) return t('실패', 'Failed');
  return batchStarted ? t('대기', 'Pending') : t('변환 가능', 'Converts');
}

// #327: blocked and failed rows show the plain cause+action pair; the stable
// code comes from preflight or the failed run. Raw worker text stays in
// row.detail for the log/report only.
function detailText(row, index) {
  if (row.status === STATUS.BLOCKED) {
    const source = batchSource?.[index];
    return failureMessage(row.code ?? 'unknown', {
      set: source?.set ?? null,
      lang: uiLang(),
      ...messageDetail(source),
    });
  }
  if (row.status === STATUS.FAILED) {
    const info = failureAt(index);
    return failureMessage(info.code, { set: info.set, lang: uiLang(), ...messageDetail(info) });
  }
  if (row.status === STATUS.RUNNING) {
    const step = stepLabel(row.step);
    // #340: makerom sends no progress for 2-4s. The row shows the elapsed time
    // instead of the worker detail (Title ID goes to the log); no fake percent.
    if (row.step === 'cia') {
      const since = ciaSince.get(index);
      return since == null ? step : `${step}, ${elapsedText(performance.now() - since)}`;
    }
    if (!row.detail) return step;
    return step ? `${step}, ${row.detail}` : row.detail;
  }
  return '';
}

function summaryText(s) {
  const blocked = s.blocked ? t(`, 변환 불가 ${s.blocked}`, `, ${s.blocked} unsupported`) : '';
  return t(
    `변환 가능 ${s.ready}개 중 성공 ${s.done}, 실패 ${s.failed}${blocked}`,
    `${s.done} done, ${s.failed} failed of ${s.ready} that convert${blocked}`,
  );
}

function paintRow(host, row) {
  host.li.dataset.status = row.status;
  host.state.textContent = statusLabel(row);
  host.detail.textContent = detailText(row, host.index);
  const label = artLabel(row);
  host.art.textContent = label ? artBadgeText(label) : '';
  host.art.classList.toggle('hidden', !label || !batchArtEligible());
  const interactive = !!row.ok && batchArtEligible();
  const selected = host.index === selectedIndex;
  host.li.dataset.selected = String(selected);
  host.li.dataset.edit = String(interactive && !running); // clickable only before a run
  if (interactive) {
    host.li.setAttribute('role', 'button');
    host.li.setAttribute('aria-pressed', String(selected));
    host.li.setAttribute('aria-disabled', String(running));
    host.li.tabIndex = running ? -1 : 0;
  } else {
    host.li.removeAttribute('role');
    host.li.removeAttribute('aria-pressed');
    host.li.removeAttribute('aria-disabled');
    host.li.tabIndex = -1;
  }
  if (row.status === STATUS.DONE && row.result?.url) {
    host.link.href = row.result.url;
    host.link.download = row.result.name;
    host.link.textContent = `⬇ ${row.result.name} (${row.result.mb} MB)`;
    host.link.classList.remove('hidden');
  } else {
    host.link.classList.add('hidden');
    host.link.removeAttribute('href');
    host.link.textContent = '';
  }
}

function makeRow(row, index) {
  const li = document.createElement('li');
  li.className = 'batch-row';
  const head = document.createElement('div');
  head.className = 'batch-row-head';
  const name = document.createElement('span');
  name.className = 'batch-zip';
  name.textContent = row.name;
  const state = document.createElement('span');
  state.className = 'batch-state';
  head.append(name, state);
  const titleRow = document.createElement('div');
  titleRow.className = 'batch-row-title';
  const title = document.createElement('span');
  title.className = 'batch-title';
  title.textContent = row.title ?? t('게임을 인식하지 못함', 'Unrecognized game');
  const art = document.createElement('span');
  art.className = 'batch-art hidden'; // paintRow shows it when the row has custom art
  titleRow.append(title, art);
  const detail = document.createElement('span');
  detail.className = 'batch-detail';
  const link = document.createElement('a');
  link.className = 'btn btn-ghost btn-sm batch-dl';
  link.addEventListener('click', () => trackSave('batch')); // #175: saved, not just built
  li.append(head, titleRow, detail, link);
  li.addEventListener('click', (e) => {
    if (e.target.closest?.('a')) return; // download link, not row selection
    if (canEditRow(batch?.[index])) selectRow(index);
  });
  li.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.target.closest?.('a') || !canEditRow(batch?.[index])) return;
    e.preventDefault();
    selectRow(index);
  });
  rowEls.set(index, { li, state, detail, link, art, index });
  paintRow(rowEls.get(index), row);
  return li;
}

function paintBatchHeader() {
  const s = summary(batch ?? []);
  const hint = $('gateBatchHint');
  hint.textContent = batchArtEligible()
    ? t('변환하기 전에 확인하세요. 게임 줄을 누르면 그 게임의 아이콘/배너를 바꿀 수 있습니다. 변환 불가인 게임은 이유가 표시되고 건너뜁니다.',
      'Check before converting. Select a game row to change that game\'s icon and banner. Unsupported games show the reason and are skipped.')
    : t('변환하기 전에 확인하세요. 변환 불가인 게임은 이유가 표시되고 건너뜁니다.',
      'Check before converting. Unsupported games show the reason and are skipped.');
  batchCount.textContent = checking
    ? t('확인 중…', 'Checking…')
    : batch
      ? t(`${s.ready}/${s.total} 변환 가능`, `${s.ready}/${s.total} convert`)
      : checkError ? t('확인 실패', 'Check failed') : '';
  batchMsg.textContent = checking
    ? t('롬셋과 바이오스를 확인하는 중…', 'Checking romsets and BIOS…')
    : checkError;
  batchMsg.classList.toggle('hidden', !(checking || checkError));
  const showSummary = !!batch && batchStarted;
  batchSummary.classList.toggle('hidden', !showSummary);
  if (showSummary) batchSummary.textContent = summaryText(s);
  const resultLine = $('gateResultLine');
  if (resultLine && showSummary) resultLine.textContent = summaryText(s);
  paintPreflightProgress();
  paintBatchAll();
}

/* ── #81 one ZIP with every completed result (per-row links stay) ───────── */
function paintBatchAll() {
  const n = batch ? summary(batch).done : 0;
  const show = wantsBatch() && n > 0;
  dlAllBtn.classList.toggle('hidden', !show);
  dlAllBtn.disabled = show && bundleBusy;
  if (!show) { dlAllBtn.textContent = ''; paintResult(); return; }
  // #387: a whole-romset bundle takes minutes, so the button reports progress.
  dlAllBtn.textContent = bundleBusy
    ? t(`ZIP 만드는 중… ${percentText(bundleDone)}`, `Building ZIP… ${percentText(bundleDone)}`)
    : t(`전체 다운로드 (${n})`, `Download all (${n})`);
  paintResult();
}

// #387: one entry per completed row, taken from the disk store. Finished games
// are already files there, so bundling never re-reads or copies them. Same-name
// results (the same zip dropped twice) get " (2)"-style names.
function bundleEntries(indexes) {
  const used = new Set();
  return resultStore.entries(indexes).map((entry) => ({
    name: uniqueEntryName(entry.name, used),
    blob: entry.blob,
  }));
}

// The picker exists or it does not; whether its writable works is discovered on
// the first use, which is why the caller falls back to parts instead of failing.
const canSaveToDisk = () => typeof window?.showSaveFilePicker === 'function';

// The save picker streams straight to the file the user picked, so the bundle
// size is bounded by the disk, not by the browser's ~2 GiB Blob ceiling (#387).
// Returns false only when the picker cannot open here, so the caller can fall
// back to split parts. A write failure throws (disk full, I/O error), and an
// abort is the user's decision and is rethrown.
async function saveBundleToDisk(entries, name, onProgress) {
  let handle;
  try {
    handle = await window.showSaveFilePicker({
      suggestedName: name,
      types: [{ description: 'ZIP archive', accept: { 'application/zip': ['.zip'] } }],
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return false; // no usable picker (e.g. createWritable is missing): use parts
  }
  let writable;
  try {
    writable = await handle.createWritable();
  } catch {
    return false; // same: the picker cannot write here
  }
  try {
    await writeZip(writable, entries, { onProgress });
    return true;
  } catch (err) {
    try { await writable.abort(); } catch { /* already closed */ }
    throw err; // a write failure is a real failure, not a reason to split
  }
}

// The split fallback builds one complete ZIP per part, hands it to the browser
// and releases it shortly after. Part sizes are chosen to stay under the Blob
// ceiling, and releasing them keeps the page from accumulating them. The revoke
// is deferred: Safari has needed the blob URL to outlive the click's task for
// large files, and this path exists mostly for the browsers without a picker.
const RELEASE_AFTER_MS = 60_000;
function clickDownload(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), RELEASE_AFTER_MS);
}

// Firefox and Safari have no save picker, so the bundle is split into complete
// ZIPs that each fit a Blob. Every part opens on its own; the browser may ask
// to allow more than one download. Progress covers the whole bundle, so a part
// does not restart the bar.
async function downloadParts(parts, base, seq, onProgress) {
  const total = parts.reduce((n, part) => n + part.bytes, 0);
  let done = 0;
  for (let i = 0; i < parts.length; i++) {
    if (seq !== bundleSeq) return false;
    const name = partName(base, i, parts.length);
    const start = done;
    const blob = await zipBlob(parts[i].entries, {
      onProgress: (at) => onProgress?.(start + at, total),
    });
    if (seq !== bundleSeq) return false;
    done = start + parts[i].bytes;
    clickDownload(blob, name);
    logEvent('', `[ZIP] ${name} ${(blob.size / 1048576).toFixed(1)} MB`, 'meta');
    // Give the browser a moment to register the first download before handing it
    // the next one. The exact gap is untested; it only has to be short enough not
    // to dominate a many-part bundle (8 parts cost ~2 s at 300 ms).
    if (i + 1 < parts.length) await new Promise((resolve) => { setTimeout(resolve, 300); });
  }
  return true;
}

async function downloadBatchZip() {
  if (bundleBusy || !wantsBatch()) return;
  bundleBusy = true;
  bundleDone = 0;
  paintBatchAll();
  const seq = ++bundleSeq;
  try {
    // A row shows DONE as soon as the worker posts it, but its file may still be
    // landing; waiting for the store keeps a just-finished game in the bundle.
    await resultStore.settled();
    if (seq !== bundleSeq) return;
    // Row indexes address the disk store; `batch` order is the ZIP order (#338).
    // The store, not the row's link, decides what is in the bundle: the link is
    // assigned one tick later by publishResult, so it is not a reliable signal.
    const indexes = [];
    for (let i = 0; i < (batch ?? []).length; i++) {
      if (batch[i].status === STATUS.DONE && resultStore.get(i)) indexes.push(i);
    }
    if (indexes.length === 0) return;
    const base = `neo3ds-batch-${indexes.length}games.zip`;
    const entries = bundleEntries(indexes);
    const onProgress = (done, total) => {
      if (seq !== bundleSeq) return;
      bundleDone = total ? done / total : 0;
      paintBatchAll();
    };
    if (canSaveToDisk()) {
      const saved = await saveBundleToDisk(entries, base, onProgress);
      if (seq !== bundleSeq) return;
      if (saved) {
        logEvent('', t(`[ZIP] ${indexes.length}개 결과를 ${base}로 저장했습니다`,
          `[ZIP] Saved ${indexes.length} results into ${base}`), 'meta');
        trackSave('batch'); // #175
        return;
      }
      // #442: only a picker that cannot open here falls back. A real write
      // failure (disk full, I/O error) is thrown and reaches the catch below, so
      // it is reported as a failure instead of leaving partial parts behind.
      logEvent('', t('[ZIP] 저장 창을 쓸 수 없어 나눠 받습니다',
        '[ZIP] Save dialog unavailable, downloading in parts'), 'info');
    }
    const done = await downloadParts(splitPlan(entries), base, seq, onProgress);
    if (!done || seq !== bundleSeq) return;
    logEvent('', t(`[ZIP] ${indexes.length}개 결과를 ${base}로 내려받았습니다`,
      `[ZIP] Downloaded ${indexes.length} results as ${base}`), 'meta');
    trackSave('batch'); // #175
  } catch (err) {
    if (seq !== bundleSeq) return;
    // Closing the save dialog is a decision, not a failure.
    if (err?.name === 'AbortError') logEvent('', t('[ZIP] 저장을 취소했습니다', '[ZIP] Save canceled'), 'meta');
    else logEvent('', t(`[ZIP 실패] ${err?.message ?? err}`, `[ZIP failed] ${err?.message ?? err}`), 'fail');
  } finally {
    if (seq === bundleSeq) {
      bundleBusy = false;
      bundleDone = 0;
      paintBatchAll();
    }
  }
}

dlAllBtn.addEventListener('click', () => { void downloadBatchZip(); });
$('gateDl').addEventListener('click', () => trackSave(dlMode)); // #175

function updateRow(index) {
  if (!batch) return;
  const host = rowEls.get(index);
  if (host) paintRow(host, batch[index]);
  paintRowsScroll();
}

function renderBatch() {
  batchPanel.classList.toggle('hidden', !wantsBatch());
  if (!wantsBatch()) {
    resultOrder = null;
    rowEls.clear();
    batchRowsEl.replaceChildren();
    paintRowsScroll();
    paintBatchAll();
    return;
  }
  if (selectedIndex >= 0 && !batch?.[selectedIndex]?.ok) selectedIndex = -1;
  rowEls.clear();
  const frag = document.createDocumentFragment();
  // #338: display only. makeRow always gets the original index so failInfo,
  // rowEls and ZIP order keep pointing at the same row.
  const order = resultOrder?.length === (batch ?? []).length
    ? resultOrder
    : (batch ?? []).map((_, i) => i);
  for (const i of order) frag.appendChild(makeRow(batch[i], i));
  batchRowsEl.replaceChildren(frag);
  paintRowsScroll();
  paintBatchHeader();
}

/* #138/#150: 3줄까지만 보이고 넘으면 목록 안에서 스크롤한다. 줄 높이가
   글꼴·이유 문구에 따라 달라지므로 실제 렌더된 높이로 상한을 잡는다. */
const ROWS_VISIBLE = 3;
function paintRowsScroll() {
  const rows = batchRowsEl.children;
  const first = rows[0];
  if (rows.length <= ROWS_VISIBLE || !first) {
    batchRowsEl.style.maxHeight = '';
    batchRowsEl.classList.remove('scroll');
    batchRowsEl.removeAttribute('tabindex');
    return;
  }
  const gap = parseFloat(getComputedStyle(batchRowsEl).rowGap) || 0;
  // #338: a done row can be taller (download link), so size the window from the
  // tallest of the visible rows instead of only the first one.
  const visible = Array.from(rows).slice(0, ROWS_VISIBLE);
  const h = Math.max(...visible.map((r) => r.getBoundingClientRect().height));
  batchRowsEl.style.maxHeight = `${Math.round(h * ROWS_VISIBLE + gap * (ROWS_VISIBLE - 1))}px`;
  batchRowsEl.classList.add('scroll');
  batchRowsEl.tabIndex = 0;
}

/* ── File intake / run button state ────────────────────────────────────── */
function ingest(list, { folder = false } = {}) {
  const dropped = [...list];
  const zips = dropped.filter((f) => f.name.toLowerCase().endsWith('.zip'));
  // #442: one file per name, or the worker's name lookup converts the same zip twice.
  files = uniqueZips(zips);
  rejectedFiles = dropped.length - zips.length;
  duplicateFiles = zips.length - files.length;
  folderDropped = folder;
  if (!running) { resetOverall(); resetResults(); syncOutput(); }
  refreshRun();
}

function refreshRun() {
  const names = files.map((f) => f.name).join(', ');
  const fileLabel = $('gateFile');
  fileLabel.textContent = files.length === 0
    ? ''
    : t(`${files.length}개: ${names}`, `${files.length} file${files.length === 1 ? '' : 's'}: ${names}`);
  fileLabel.classList.toggle('hidden', files.length === 0);
  const notes = [];
  if (folderDropped) {
    notes.push(t('폴더는 지원하지 않습니다. 폴더 안의 게임 zip을 올려 주세요.',
      'Folders are not supported. Drop the game zips inside it.'));
  }
  if (rejectedFiles > 0) {
    notes.push(t(`zip 파일만 지원합니다 (${rejectedFiles}개 제외)`,
      `Only .zip files are supported (${rejectedFiles} ignored)`));
  }
  if (duplicateFiles > 0) {
    notes.push(t(`같은 이름의 zip은 마지막 것만 사용합니다 (${duplicateFiles}개)`,
      `Same-name zips: only the last one is used (${duplicateFiles})`));
  }
  $('gateMeta').textContent = notes.join(', ');

  // #143: a disabled Convert always says why, and the same check that builds
  // the list decides it.
  let disabled = running || artBusy;
  let hint = '';
  if (gameZips().length === 0) {
    disabled = true;
    hint = t('게임 zip을 올리세요', 'Drop a game zip');
  } else if (checking) {
    disabled = true;
    hint = t('롬셋과 바이오스를 확인하는 중…', 'Checking romsets and BIOS…');
  } else if (checkError) {
    disabled = true;
    hint = checkError;
  } else if (!checkRows || checkFiles !== files) {
    disabled = true;
  } else if (wantsBatch()) {
    if (summary(batch ?? []).ready === 0) {
      disabled = true;
      hint = t('변환 가능한 게임이 없습니다. 목록의 이유를 확인하세요.',
        'No game here can be converted. Check the reason in the list.');
    }
  } else if (!singleRow?.ok) {
    disabled = true;
    hint = failureMessage(singleRow?.code ?? 'unknown', {
      set: singleRow?.set ?? null,
      lang: uiLang(),
      ...messageDetail(singleRow),
    });
  }
  if (running) hint = '';
  else if (artBusy) hint = t('이미지 확인 중…', 'Checking the image…');
  const hintEl = $('gateRunHint');
  hintEl.textContent = hint;
  hintEl.classList.toggle('hidden', !hint);
  runBtn.disabled = disabled;
  paintSystemHint();
}

// #418: the System pick and the dropped neogeo.zip can disagree, and the build
// silently follows the ZIP. Say so before Convert instead of after, where the only
// trace used to be one neutral log line. Uses the same rule the worker runs
// (bioschoice.js), so the hint cannot promise something the build won't do.
function paintSystemHint() {
  const el = $('gateSystemHint');
  if (!el) return;
  const picked = $('gateSystem').value;
  const profile = checkFiles === files ? checkBios : null;
  let text = '';
  // Only a readable profile can be compared: no ZIP, a corrupt ZIP, or a preflight
  // still running all mean "no opinion yet". The list above explains a missing BIOS,
  // so this stays quiet rather than guess (an unreadable ZIP must show nothing).
  if (profile?.present && !profile.error && picked !== 'auto') {
    const startMvs = picked !== 'aes'; // only 'auto' stays out of this branch
    const { overridden } = resolveBios({
      hasAes: profile.aes.length > 0,
      hasMvs: profile.mvs.length > 0,
      startMvs,
    });
    if (overridden) {
      // Name the chips involved, so the reader can act. A chip present under the right
      // name but failing the CRC is named too: the log and this hint must agree, and
      // the fix there is a different romset version, not a missing file.
      const gaps = biosGaps(profile);
      const names = overridden === 'aes' ? gaps.aes : gaps.mvs;
      const chips = [...names.wrong, ...names.missing].join(' / ') || '?';
      text = startMvs
        ? t(`neogeo.zip에 MVS 바이오스가 없습니다 (${chips}). 이번 변환은 AES로 만듭니다.`,
            `neogeo.zip has no MVS BIOS (${chips}). These files will be built for AES.`)
        : t(`neogeo.zip에 AES 바이오스가 없습니다 (${chips}). 이번 변환은 MVS로 만듭니다.`,
            `neogeo.zip has no AES BIOS (${chips}). These files will be built for MVS.`);
    }
  }
  el.textContent = text;
  el.classList.toggle('hidden', !text);
}

document.querySelectorAll('input[name="gateMode"]').forEach((r) => r.addEventListener('change', () => {
  if (!running) { resetOverall(); resetResults(); syncOutput(); }
  refreshRun();
}));
{ // Deep-link: convert.html?mode=pack preselects the output (?mode=cia = default).
  const m = new URLSearchParams(location.search).get('mode');
  const radio = m && document.querySelector(`input[name="gateMode"][value="${m}"]`);
  if (radio) { radio.checked = true; syncOutput(); refreshRun(); }
}
syncOutput(); // initial state: no files -> everything hidden
input.addEventListener('change', () => ingest(input.files));
// #418: a System pick already made stays put while the ZIP changes, so the hint
// must follow the pick as well as the newly read BIOS profile.
$('gateSystem').addEventListener('change', paintSystemHint);
for (const ev of ['dragover', 'dragenter']) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); });
for (const ev of ['dragleave', 'drop']) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); });
drop.addEventListener('drop', (e) => {
  // A dropped folder has no File entries in Chrome/Firefox, so detect it from
  // the item list; otherwise it would disappear without any message (#79).
  const items = [...(e.dataTransfer.items ?? [])];
  const folder = items.some((it) => it.webkitGetAsEntry?.()?.isDirectory);
  ingest(e.dataTransfer.files, { folder });
});

/* ── 4-step pipe: stage highlight only (#147) ─────────────────────────── */
const PIPE_STEPS = ['load', 'romfs', 'art', 'cia'];

function setStep(name, cls) {
  const li = pipe.querySelector(`[data-step="${name}"]`);
  if (!li) return;
  li.classList.remove('now', 'done');
  if (cls) li.classList.add(cls);
}

function resetPipe() {
  for (const s of PIPE_STEPS) setStep(s, null);
}

function markRunningRowsFailed(message) {
  if (!batch) return 0;
  let marked = 0;
  for (let i = 0; i < batch.length; i++) {
    if (batch[i].status === STATUS.RUNNING) {
      failInfo.set(i, { code: 'crash', stage: 'worker' });
      markFailed(batch, i, message);
      trackFail(batchSource?.[i]?.set, 'worker', 'crash');
      marked++;
    }
  }
  renderBatch();
  return marked;
}

/* ── #81 overall progress bar + progress focus ────────────────────────── */
// single: stage progress of this game. batch: finished games plus every game
// in flight (#122: the page may run several workers at once). A batch stays
// ≤99% until finishBatchRun(), and a cancelled/errored run keeps its value.
// `textOnly` is the #340 cia ticker: it advances the seconds text without
// touching aria-valuenow/valuetext or the fill, so assistive tech is only
// notified on real progress messages.
function renderOverall(textOnly = false) {
  if (!overallView) return;
  const f = Math.max(0, Math.min(1, Number(overallView.fraction) || 0));
  const pct = percentText(f);
  let label;
  if (overallView.end === 'cancel') label = t(`취소됨, ${pct}`, `Canceled, ${pct}`);
  else if (overallView.end === 'error') label = t(`중단됨, ${pct}`, `Stopped, ${pct}`);
  else if (overallView.kind === 'batch') {
    const total = Math.max(1, overallView.ready);
    const finished = Math.min(total, Math.max(0, overallView.done));
    label = t(`완료 ${finished}/${total}, ${pct}`, `Done ${finished}/${total}, ${pct}`);
  } else {
    const elapsed = singleCiaSince != null && overallView.end == null
      ? `, ${elapsedText(performance.now() - singleCiaSince)}` : '';
    label = overallView.end === 'done'
      ? t(`완료 ${pct}`, `Done ${pct}`)
      : t(`변환 중 ${pct}${elapsed}`, `Converting ${pct}${elapsed}`);
  }
  overallText.textContent = label;
  if (textOnly) return;
  const percent = Math.round(f * 100);
  overallBar.setAttribute('aria-valuenow', String(percent));
  overallBar.setAttribute('aria-valuetext', label);
  overallFill.style.width = `${percent}%`;
}

function resetOverall() {
  resultOrder = null; // inputs changed under a finished run: show zip order again
  stopCiaTicker();
  overallView = null;
  overallBox.classList.add('hidden');
  overallFill.style.width = '0%';
  overallBar.setAttribute('aria-valuenow', '0');
  overallBar.setAttribute('aria-valuetext', '');
}

function startOverall(isBatch, ready) {
  overallView = {
    fraction: 0, kind: isBatch ? 'batch' : 'single', ready: Math.max(1, ready),
    done: 0, running: new Map(), end: null,
  };
  overallBox.classList.remove('hidden');
  renderOverall();
}

function overallFractionNow() {
  return batchFraction({
    ready: overallView.ready, done: overallView.done, running: [...overallView.running.values()],
  });
}

// `row` is the batch row this message belongs to (single runs pass -1).
function updateOverallProgress(m, row = -1) {
  if (!overallView) return;
  if (overallView.kind === 'batch') {
    if (row >= 0) overallView.running.set(row, { step: m.step, frac: m.frac });
    overallView.fraction = overallFractionNow();
  } else {
    overallView.fraction = stageFraction(m.step, m.frac);
  }
  renderOverall();
}

// One batch row ended (done or failed): count that game as complete.
function finishOverallRow(index) {
  if (!overallView || overallView.kind !== 'batch') return;
  if (typeof index === 'number' && index >= 0) overallView.running.delete(index);
  overallView.done = Math.min(overallView.ready, overallView.done + 1);
  overallView.fraction = overallFractionNow();
  renderOverall();
}

function completeOverall() {
  if (!overallView) return;
  overallView.fraction = 1;
  if (overallView.kind === 'batch') {
    overallView.done = overallView.ready;
    overallView.running.clear();
    overallView.end = null;
  } else {
    overallView.end = 'done';
  }
  renderOverall();
}

function endOverall(kind) {
  if (!overallView) return;
  overallView.end = kind;
  renderOverall();
}

/* ── #340 cia elapsed ticker ─────────────────────────────────────────────
   runMakerom() is one synchronous WASM call, so no progress arrives while it
   runs (2-4s). One shared 200ms timer updates text nodes only; it must not go
   through updateRow()/paintRowsScroll(), which forces layout on every paint. */
const CIA_TICK_MS = 200;

function startCiaTicker() {
  if (ciaTimer != null) return;
  ciaTimer = setInterval(tickCia, CIA_TICK_MS);
}

function stopCiaTicker() {
  if (ciaTimer != null) clearInterval(ciaTimer);
  ciaTimer = null;
  ciaSince.clear();
  singleCiaSince = null;
}

function tickCia() {
  let active = false;
  if (batch) {
    for (let i = 0; i < batch.length; i++) {
      const row = batch[i];
      if (row.status !== STATUS.RUNNING || row.step !== 'cia') continue;
      active = true;
      const host = rowEls.get(i);
      if (host) host.detail.textContent = detailText(row, i);
    }
  }
  if (singleCiaSince != null && overallView?.kind === 'single' && overallView.end == null) {
    active = true;
    renderOverall(true); // #340: text only; aria-valuetext stays on progress
  }
  if (!active) stopCiaTicker();
}

// #81: the run button scrolls to the progress section and puts focus on its
// heading, so keyboard/screen-reader users land on the live progress. The
// conversion never moves focus again.
function focusProgress() {
  if (!progressSection || !progressH2) return;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
  progressSection.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  progressH2.focus({ preventScroll: true });
}

/* ── Run ───────────────────────────────────────────────────────────────── */
runBtn.addEventListener('click', () => {
  const mode = currentMode();
  if (running || artBusy || files.length === 0) return;
  const isBatch = wantsBatch();
  if (!checkRows || checkFiles !== files || checkError) return;
  if (isBatch && (!batch || summary(batch).ready === 0)) return;
  if (!isBatch && !singleRow?.ok) return;

  focusProgress(); // #81: show the progress section without hunting for it
  running = true;
  runInputs = { files, mode };
  trackStart(mode, isBatch, gameZips().length);
  runBtn.disabled = true;
  cancelBtn.classList.remove('hidden');
  resetResults(); // #74/#143: a new run drops every previous result and download URL
  resultMode = mode; // #442: name this run's result with the mode it started in
  // #387: park this run's results on disk before the first one arrives.
  runSeq++;
  cancelled = false;
  void resultStore.begin();
  logEl.textContent = '';
  resetPipe();
  runT0 = performance.now();
  singleStep = null;
  singleStage = null;
  rowT0.clear();
  rowMeta.clear();
  failInfo.clear();
  singleFail = null;
  lastErrorDetail = '';
  failMessages = [];

  if (isBatch) {
    // Fresh statuses for this run, but keep every row's chosen picture (#76).
    const prevArt = new Map((batch ?? []).map((row) => [row.name, row.art]));
    batch = createBatch(batchSource);
    for (let i = 0; i < batch.length; i++) setArt(batch, i, prevArt.get(batch[i].name) ?? null);
    readyIndexes = batch.map((row, i) => (row.ok ? i : -1)).filter((i) => i >= 0);
    batchStarted = true;
    markRunning(batch, readyIndexes[0]);
    renderBatch();
  }
  startOverall(isBatch, isBatch ? readyIndexes.length : 1);
  refreshArtLock(); // editing is only possible before the run starts

  workers = [];
  const base = {
    files, region: $('gateRegion').value, system: $('gateSystem').value, mode, lang: uiLang(),
    art: artEligible() ? artEditor.getFiles() : null,
  };
  if (isBatch) startBatchRun(base);
  else startSingleRun(base);
});

/* ── #122 worker pool ────────────────────────────────────────────────────
   One game per worker, the page owns the queue. A worker that finishes a game
   takes the next one instead of sitting idle, and the pool size comes from
   batch.js (memory first: each worker holds a whole romset, ~150MB peak). */
function spawnWorker(base) {
  const w = new Worker(new URL('./vendor/conv/worker.js', import.meta.url), { type: 'module' });
  w.base = base;
  w.job = null;
  w.onerror = (e) => workerFailed(w, e.message || 'load failed', e.error?.stack ?? null);
  w.onmessage = (e) => onWorkerMessage(w, e.data);
  workers.push(w);
  return w;
}

function isMobileBrowser() {
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod/i.test(ua)) return true;
  return navigator.maxTouchPoints > 1 && window.matchMedia?.('(pointer: coarse)')?.matches === true;
}

function startSingleRun(base) {
  const w = spawnWorker(base);
  w.single = true;
  w.job = { id: ++jobId, row: -1 };
  rowT0.set(-1, performance.now());
  rowMeta.set(-1, { romset: false });
  singleStep = 'load';
  logEvent('', t('▶ 1개 게임, 워커 1', '▶ 1 game, 1 worker'), 'meta');
  logStage(-1, 'load');
  w.postMessage({ ...base, id: w.job.id, batch: null });
}

function startBatchRun(base) {
  queue = readyIndexes.slice();
  batchT0 = performance.now();
  const size = poolSize({
    ready: readyIndexes.length,
    cores: navigator.hardwareConcurrency ?? 2,
    memory: navigator.deviceMemory ?? null,
    mobile: isMobileBrowser(),
  });
  logEvent('', t(`▶ ${readyIndexes.length}개 게임, 워커 ${size}`,
    `▶ ${readyIndexes.length} games, ${size} worker${size === 1 ? '' : 's'}`), 'meta');
  for (let i = 0; i < size; i++) spawnWorker(base);
  for (const w of workers) if (!pushJob(w)) break;
}

// Hand the next ready game to an idle worker; false when the queue is empty.
function pushJob(w) {
  const row = queue.shift();
  if (row == null) { w.job = null; return false; }
  w.job = { id: ++jobId, row };
  rowT0.set(row, performance.now());
  rowMeta.set(row, { romset: false });
  markRunning(batch, row);
  rowProgress(batch, row, 'load', '');
  updateRow(row);
  logStage(row, 'load');
  w.postMessage({
    ...w.base, id: w.job.id,
    batch: [{ name: batch[row].name, art: artPayload(batch[row]) }],
  });
  return true;
}

function jobFinished(w, job) {
  w.job = null;
  if (!running) return; // cancelled: finish() already terminated the pool
  if (pushJob(w)) return;
  if (workers.every((x) => x.job == null)) finishBatchRun();
}

// Every way a row can fail ends the same way: mark, redraw, count, log.
// `stage` overrides the row's last progress step for a worker crash (#125);
// `code` is the worker's machine-readable reason (#175).
function failRow(row, message, stage = null, code = null) {
  const secs = rowSecs(row);
  // markFailed clears row.step, so read the analytics stage first.
  const failedAt = stage ?? batch?.[row]?.step ?? null;
  rememberFailure(message); // raw: the report reproduces the error (#327)
  failInfo.set(row, { code: code ?? null, stage: failedAt });
  markFailed(batch, row, message);
  ciaSince.delete(row); // #340: no ticker updates for a failed row
  trackFail(batchSource?.[row]?.set, failedAt, code);
  updateRow(row);
  finishOverallRow(row);
  paintBatchHeader();
  logGameFail(row, message, secs);
  showBatchFailures(); // #172: the reason must also land in #progress
}

function finishBatchRun() {
  const s = summary(batch);
  const secs = ((performance.now() - batchT0) / 1000).toFixed(1);
  // #338: set the display order before finish(), whose syncOutput() may render
  // the list again. Cancel and rerun never reach here, so they keep zip order.
  resultOrder = displayOrder(batch);
  completeOverall();
  finish();
  for (const step of PIPE_STEPS) setStep(step, 'done');
  renderBatch();
  // Only the list's own scroll moves; the page viewport stays where it is.
  if (batchRowsEl.classList.contains('scroll')) batchRowsEl.scrollTop = 0;
  logEvent('', t(`■ 성공 ${s.done}, 실패 ${s.failed}, ${secs}초`,
    `■ ${s.done} done, ${s.failed} failed, ${secs}s`), 'meta');
}

// A crashed worker loses its game (failed row) and is replaced while work is
// left, so one bad game cannot strand the rest of the queue.
function workerFailed(w, message, detail = null) {
  const job = w.job;
  if (detail) lastErrorDetail = String(detail).slice(0, 1000);
  workers = workers.filter((x) => x !== w);
  try { w.terminate(); } catch { /* already gone */ }
  if (!running) return;
  if (w.single) {
    markRunningRowsFailed(t('워커 오류', 'Worker error'));
    singleFail = { code: 'crash', stage: 'worker' };
    trackFail(singleRow?.set, 'worker', 'crash');
    endOverall('error');
    finish();
    failAlert(message, { code: 'crash', set: singleRow?.set });
    logGameFail(-1, t(`워커 오류 (${message})`, `worker error (${message})`), rowSecs(-1));
    return;
  }
  if (job == null) {
    // #442: an idle worker holds no game. Failing a row here would blame a game
    // this worker never touched, and finish() would end a batch the other
    // workers are still converting. Retire it and let the pool drain.
    logEvent('', t(`워커 오류 (${message})`, `worker error (${message})`), 'warn');
    return;
  }
  failRow(job.row, message, 'worker', 'crash');
  if (queue.length) pushJob(spawnWorker(w.base));
  else if (workers.every((x) => x.job == null)) finishBatchRun();
}

// The newest stage message marks the pipe. With parallel workers this is the
// latest stage across games; per-game truth lives in the batch list.
function pipeStep(m) {
  const idx = PIPE_STEPS.indexOf(m.step);
  if (idx < 0) return;
  PIPE_STEPS.forEach((s, i) => setStep(s, i < idx ? 'done' : i === idx ? 'now' : null));
}

function onWorkerMessage(w, m) {
  const job = w.job;
  if (!job || m.id !== job.id) return;
  if (w.single) return onSingleMessage(m);
  const row = job.row;
  if (m.type === 'progress') {
    pipeStep(m);
    updateOverallProgress(m, row);
    if (/^romset /i.test(m.detail ?? '') && rowMeta.get(row)?.romset === false) {
      rowMeta.get(row).romset = true;
      logEvent(gameTag(row), m.detail, 'info');
    }
    logBiosLine(row, m.detail);
    const stepChanged = !!batch?.[row] && batch[row].step !== m.step;
    if (stepChanged) logStage(row, m.step);
    if (batch?.[row] && m.step === 'cia') {
      // #340: the row shows elapsed seconds, so the Title ID moves to the log
      // once; the makerom call then stays silent until batch-one/batch-error.
      if (stepChanged) logEvent(gameTag(row), m.detail, 'info');
      if (!ciaSince.has(row)) {
        ciaSince.set(row, performance.now());
        startCiaTicker();
      }
    }
    rowProgress(batch, row, m.step, m.detail);
    updateRow(row);
  } else if (m.type === 'batch-one') {
    const name = downloadName({ ...m.stats, mode: runMode() });
    ciaSince.delete(row); // #340: the shared ticker stops on its next tick
    // #387: park the result on disk before publishing the link. Chrome caps the
    // page's total Blob size at ~2 GiB, so holding every result would make the
    // later ones unreadable — the per-game links included.
    markDone(batch, row, { url: null, name, mb: m.stats.ciaMB });
    updateRow(row);
    finishOverallRow(row);
    publishResult(row, m.bin, name, m.stats, runSeq);
    trackDone(m.stats.set);
    paintBatchHeader();
    logSystemOverride(row, m.stats.system);
    logGameDone(row, name, m.stats.ciaMB, rowSecs(row));
    jobFinished(w, job);
  } else if (m.type === 'batch-error' || m.type === 'error') {
    failRow(row, m.message, null, m.code);
    jobFinished(w, job);
  }
  // batch-done carries no per-row news: jobFinished already ran for the game.
}

function onSingleMessage(m) {
  if (m.type === 'progress') {
    pipeStep(m);
    singleStage = m.step ?? null;
    if (/^romset /i.test(m.detail ?? '') && rowMeta.get(-1)?.romset === false) {
      rowMeta.get(-1).romset = true;
      logEvent(gameTag(-1), m.detail, 'info');
    }
    logBiosLine(-1, m.detail);
    if (m.step !== singleStep) {
      singleStep = m.step;
      logStage(-1, m.step);
      if (m.step === 'cia') logEvent('', m.detail, 'info'); // #340: Title ID once
    }
    if (m.step === 'cia' && singleCiaSince == null) {
      singleCiaSince = performance.now();
      startCiaTicker();
    }
    updateOverallProgress(m);
  } else if (m.type === 'done') {
    // #442: finish() clears runInputs, so read this run's mode before it.
    const mode = runMode();
    completeOverall();
    finish();
    trackDone(m.stats.set);
    for (const s of PIPE_STEPS) setStep(s, 'done');
    showDownload(m.cia, downloadName({ ...m.stats, mode }), mode);
    showStats({ ...m.stats, mode });
    logSystemOverride(-1, m.stats.system);
    logGameDone(-1, downloadName({ ...m.stats, mode }), m.stats.ciaMB, m.stats.secs);
    if (m.stats.tiles) logEvent('   ', t(
      `타일 ${m.stats.tiles.toLocaleString()}개, 그래픽 ${m.stats.spriteRawMB}MB → ${m.stats.spritePackedMB}MB`,
      `${m.stats.tiles.toLocaleString()} tiles, graphics ${m.stats.spriteRawMB} MB → ${m.stats.spritePackedMB} MB`), 'info');
  } else if (m.type === 'error') {
    markRunningRowsFailed(m.message);
    singleFail = { code: m.code ?? null, stage: singleStage };
    trackFail(singleRow?.set, singleStage, m.code);
    endOverall('error');
    finish();
    failAlert(m.message, { code: m.code ?? 'unknown', set: singleRow?.set });
    logGameFail(-1, m.message, rowSecs(-1));
  }
}

function downloadName(stats) {
  const mode = stats.mode ?? runMode();
  if (mode === 'pack') return `${stats.rom}.neo3ds`;
  return `${stats.rom}.cia`;
}

// #143: one result block in #progress answers "what do I do now?" without
// sending the reader back up to the form.
function resultNote() {
  const mode = resultMode ?? currentMode();
  if (mode === 'pack') return t('.neo3ds 파일을 SD의 /neo3ds/games/에 복사하세요.',
    'Copy the .neo3ds file to /neo3ds/games/ on the SD card.');
  if (wantsBatch()) return t('각 CIA를 FBI로 설치하세요.', 'Install each CIA with FBI.');
  return t('CIA를 FBI로 설치하세요.', 'Install the CIA with FBI.');
}

function paintResult() {
  const show = !$('gateDl').classList.contains('hidden')
    || !$('gateBatchAll').classList.contains('hidden');
  $('gateResult').classList.toggle('hidden', !show);
  $('gateResultNote').textContent = show ? resultNote() : '';
}

function showAlert(text) {
  const el = $('gateAlert');
  el.textContent = text;
  el.classList.toggle('hidden', !text);
  // Every failure path lands here: offer the jump to the landing-page form.
  const jump = $('gateReportJump');
  if (jump) jump.classList.toggle('hidden', !text);
}

// #327: the alert shows the same plain cause+action pair as the row. The raw
// message stays in failMessages for the log/report.
function failAlert(message, { code = 'unknown', set = null } = {}) {
  rememberFailure(message);
  showAlert(failureMessage(code, { set, lang: uiLang() }));
}

// #172: batch failures must state their reason where the reader lands after
// pressing Convert (#progress), not only in the list above the fold. Each row
// keeps its own detail line; this is the summary, capped so it stays readable.
// #327/XMR ISSUE-003: catalog names only — the user's zip name never enters
// the alert.
function showBatchFailures() {
  if (!batch) return;
  // Same rows/reasons the report will carry, so the alert cannot drift.
  const failures = failuresFrom(batch, batchSource, failInfo);
  const text = batchFailureText(failures, { lang: uiLang() });
  if (text) showAlert(text);
}

function resetResults() {
  resultOrder = null;
  resultMode = null;
  stopCiaTicker();
  revokeAllUrls();
  showAlert('');
  failMessages = [];
  $('gateResultLine').textContent = '';
  $('gateResult').classList.add('hidden');
}

function showDownload(bin, name, mode = null) {
  const dl = $('gateDl');
  clearSingleLink();
  dlMode = mode ?? runMode();
  const url = makeUrl(bin);
  dl.dataset.url = url;
  dl.href = url;
  dl.download = name;
  dl.classList.remove('hidden');
  paintResult();
}

function showStats(stats) {
  const st = $('gateResultLine');
  const kind = (stats.mode ?? runMode()) === 'pack' ? '.neo3ds' : 'CIA';
  st.textContent = t(
    `${kind} ${stats.ciaMB}MB, 메모리 ${stats.memMB ?? '?'}MB, 3DS 약 ${stats.totalMB}MB, ${stats.secs}초`,
    `${kind} ${stats.ciaMB}MB, memory ${stats.memMB ?? '?'}MB, 3DS ~${stats.totalMB}MB, ${stats.secs}s`,
  );
  paintResult();
}

function finish() {
  stopCiaTicker();
  running = false;
  cancelBtn.classList.add('hidden');
  for (const w of workers) { try { w.terminate(); } catch { /* already gone */ } }
  workers = [];
  queue = [];
  // A run that finished after its inputs changed must not leave its 100% bar
  // behind for the new file/mode selection (#81 review).
  if (runInputs && (files !== runInputs.files || currentMode() !== runInputs.mode)) resetOverall();
  runInputs = null;
  syncOutput(); // refresh the list, or start a preflight for files changed mid-run
  refreshRun();
}

cancelBtn.addEventListener('click', () => {
  if (!running) return;
  cancelled = true; // #387: results still being written to disk must not publish
  if (batch) {
    resultOrder = null; // #338: a cancelled run keeps the original zip order
    for (let i = 0; i < batch.length; i++) {
      if (batch[i].status === STATUS.RUNNING) markPending(batch, i);
    }
    renderBatch();
  }
  endOverall('cancel');
  finish();
  logEvent('', t('취소됨', 'Canceled'), 'meta');
});

