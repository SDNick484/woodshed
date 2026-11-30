// Tab-link helpers in public/tablink.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { songsterrId, findTabUrl } from '../public/tablink.js';

test('songsterrId reads the id from a song URL', () => {
  assert.equal(songsterrId('https://www.songsterr.com/a/wsa/led-zeppelin-stairway-to-heaven-tab-s27'), 27);
  assert.equal(songsterrId('https://www.songsterr.com/a/wsa/led-zeppelin-stairway-to-heaven-tab-s27?inst=bass#t1'), 27);
  assert.equal(songsterrId('https://www.songsterr.com/a/wsa/cranberries-zombie-tab-s431'), 431);
});

test('songsterrId is null for anything else', () => {
  assert.equal(songsterrId('https://example.com/x-s27'), null);
  assert.equal(songsterrId('https://www.songsterr.com/a/wsa/led-zeppelin-tabs-a25'), null);
  assert.equal(songsterrId('https://example.com/a/wsa/x-tab-s27'), null);
  assert.equal(songsterrId('https://notsongsterr.com/a/wsa/x-tab-s27'), null);
  assert.equal(songsterrId('javascript:alert(1)'), null);
  assert.equal(songsterrId('not a url'), null);
  assert.equal(songsterrId(''), null);
  assert.equal(songsterrId(null), null);
});

test('findTabUrl encodes artist and title into the search URL', () => {
  assert.equal(findTabUrl('Zombie', 'The Cranberries'), 'https://www.songsterr.com/?pattern=The%20Cranberries%20Zombie');
  assert.equal(findTabUrl('Rock & Roll?', 'AC/DC'), 'https://www.songsterr.com/?pattern=AC%2FDC%20Rock%20%26%20Roll%3F');
});

test('findTabUrl copes with a missing artist', () => {
  assert.equal(findTabUrl('Zombie', ''), 'https://www.songsterr.com/?pattern=Zombie');
  assert.equal(findTabUrl('Zombie'), 'https://www.songsterr.com/?pattern=Zombie');
});
