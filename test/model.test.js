// The shared model in public/model.js (used by the browser and the server).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STATUSES, STATUS_LABELS, STATUS_ORDER, DEFAULT_TRACKS, DEFAULT_STYLES, BLOCK_KINDS,
  pairKey, pairLabel, defaultLessonDate, parseLessonDay, splitChords, songParts, orphanPhotos,
} from '../public/model.js';

test('statuses, labels and library order', () => {
  assert.deepEqual(STATUSES, ['queued', 'bring_to_lesson', 'learning', 'playable', 'mastered']);
  assert.deepEqual(STATUSES.map((s) => STATUS_LABELS[s]), ['Queued', 'Bring to lesson', 'Learning', 'Playable', 'Mastered']);
  assert.deepEqual(STATUS_ORDER, ['learning', 'bring_to_lesson', 'queued', 'playable', 'mastered']);
  assert.deepEqual([...STATUS_ORDER].sort(), [...STATUSES].sort());
  assert.deepEqual(DEFAULT_TRACKS, ['open chords', 'power chords', 'fingerpicking', 'stretch']);
  assert.deepEqual(DEFAULT_STYLES, ['Seattle rock', 'Americana/folk', 'jangle rock', 'Alternative']);
  assert.deepEqual(BLOCK_KINDS, ['warmup', 'changes', 'strumming', 'song']);
});

test('pairKey is order-free', () => {
  assert.equal(pairKey('G', 'C'), 'C|G');
  assert.equal(pairKey('C', 'G'), 'C|G');
  assert.equal(pairKey('Em', 'D'), 'D|Em');
});

test('pairLabel', () => {
  assert.equal(pairLabel('C|G'), 'C ↔ G');
});

test('defaultLessonDate: most recent lesson weekday on or before today', () => {
  assert.equal(defaultLessonDate('2026-11-29', 2), '2026-11-24');
  assert.equal(defaultLessonDate('2026-11-24', 2), '2026-11-24');
  assert.equal(defaultLessonDate('2026-11-25', 2), '2026-11-24');
  assert.equal(defaultLessonDate('2026-11-29', 0), '2026-11-29');
  assert.equal(defaultLessonDate('2027-01-02', 4), '2026-12-31'); // across a year
  assert.equal(defaultLessonDate('2028-03-01', 1), '2028-02-28'); // across a leap day
  assert.equal(defaultLessonDate('2026-11-29', null), '2026-11-29');
  assert.equal(defaultLessonDate('2026-11-29', undefined), '2026-11-29');
});

test('parseLessonDay', () => {
  assert.equal(parseLessonDay('tue'), 2);
  assert.equal(parseLessonDay('Tuesday'), 2);
  assert.equal(parseLessonDay('TUES'), 2);
  assert.equal(parseLessonDay('2'), 2);
  assert.equal(parseLessonDay(' sun '), 0);
  assert.equal(parseLessonDay('6'), 6);
  assert.equal(parseLessonDay('saturday'), 6);
  assert.equal(parseLessonDay(''), null);
  assert.equal(parseLessonDay(undefined), null);
  assert.equal(parseLessonDay('xyz'), null);
  assert.equal(parseLessonDay('7'), null);
  assert.equal(parseLessonDay('t'), null);
  assert.equal(parseLessonDay('tuesdays'), null);
});

test('splitChords', () => {
  assert.deepEqual(splitChords('Em, C  G'), ['Em', 'C', 'G']);
  assert.deepEqual(splitChords(''), []);
  assert.deepEqual(splitChords(null), []);
  assert.deepEqual(splitChords(' ,, '), []);
  assert.deepEqual(splitChords(['Em', 'C G']), ['Em', 'C', 'G']);
});

test('songParts: tab first, blank parts ignored, list items too', () => {
  assert.deepEqual(songParts({ tab: '0.6.4', sheet: '[G]x' }), ['tab', 'sheet']);
  assert.deepEqual(songParts({ tab: '  ', sheet: '[G]x' }), ['sheet']);
  assert.deepEqual(songParts({ tab: '', sheet: '' }), []);
  assert.deepEqual(songParts({ has_tab: true, has_sheet: false }), ['tab']);
  assert.deepEqual(songParts({ has_tab: true, has_sheet: true }), ['tab', 'sheet']);
  assert.deepEqual(songParts({}), []);
});

test('orphanPhotos: a part with a photo but no music', () => {
  assert.deepEqual(orphanPhotos({ tab: '', sheet: '[G]x', tab_photo: 't.jpg', sheet_photo: 's.jpg' }), [{ part: 'tab', name: 't.jpg' }]);
  assert.deepEqual(orphanPhotos({ tab: '0.6.4', sheet: '', tab_photo: 't.jpg', sheet_photo: null }), []);
  assert.deepEqual(orphanPhotos({ tab: '  ', sheet: '', tab_photo: 't.jpg', sheet_photo: 's.jpg' }), [
    { part: 'tab', name: 't.jpg' },
    { part: 'sheet', name: 's.jpg' },
  ]);
});
