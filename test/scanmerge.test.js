// Merging a scan draft into a song (public/scanmerge.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeScanDraft } from '../public/scanmerge.js';

const song = {
  title: 'Zombie', artist: 'X', status: 'learning', tab: '', sheet: '[Em]a', notes: 'mine', bpm: null,
  tab_photo: null, sheet_photo: 's.jpg',
};
const draft = (extra) => ({ title: 'Other', artist: 'Y', status: 'learning', bpm: null, notes: '', ...extra });

test('a tab draft fills the tab and leaves the sheet alone', () => {
  const r = mergeScanDraft(song, draft({ format: 'alphatex', body: '0.6.4', notes: 'assumed quarter notes', bpm: 70 }), 'p.jpg');
  assert.equal(r.part, 'tab');
  assert.equal(r.replaces, false);
  assert.equal(r.song.tab, '0.6.4');
  assert.equal(r.song.sheet, '[Em]a');
  assert.equal(r.song.title, 'Zombie');
  assert.equal(r.song.artist, 'X');
  assert.equal(r.song.tab_photo, 'p.jpg');
  assert.equal(r.song.sheet_photo, 's.jpg');
  assert.equal(r.song.notes, 'mine\n\nFrom the scanned tab:\nassumed quarter notes');
  assert.equal(r.song.bpm, 70);
  assert.equal(song.tab, '', 'the song passed in is not changed');
});

test('a chord sheet draft over an existing sheet says it replaces it', () => {
  const r = mergeScanDraft(song, draft({ format: 'chordpro', body: '[G]new', notes: 'strum D DU' }), 'q.jpg');
  assert.equal(r.part, 'sheet');
  assert.equal(r.replaces, true);
  assert.equal(r.song.sheet, '[G]new');
  assert.equal(r.song.sheet_photo, 'q.jpg');
  assert.equal(r.song.tab_photo, null);
  assert.equal(r.song.notes, 'mine\n\nFrom the scanned chord sheet:\nstrum D DU');
});

test('bpm already set is kept', () => {
  const r = mergeScanDraft({ ...song, bpm: 90 }, draft({ format: 'alphatex', body: '0.6.4', bpm: 70 }), 'p.jpg');
  assert.equal(r.song.bpm, 90);
});

test('blank draft notes leave the notes unchanged', () => {
  const r = mergeScanDraft(song, draft({ format: 'alphatex', body: '0.6.4', notes: '  ' }), 'p.jpg');
  assert.equal(r.song.notes, 'mine');
});

test('a song with no notes gets the draft notes without a header', () => {
  const r = mergeScanDraft({ ...song, notes: '' }, draft({ format: 'alphatex', body: '0.6.4', notes: 'assumed quarter notes' }), 'p.jpg');
  assert.equal(r.song.notes, 'assumed quarter notes');
});

test('a whitespace-only part does not count as replaced', () => {
  const r = mergeScanDraft({ ...song, tab: '  \n' }, draft({ format: 'alphatex', body: '0.6.4' }), null);
  assert.equal(r.replaces, false);
  assert.equal(r.song.tab_photo, null);
});
