// Server-side checks for song bodies, used to catch bad scan transcriptions
// before they reach the editor.
import * as alphaTab from '@coderline/alphatab';
import ChordSheetJS from 'chordsheetjs';
import { texErrors, barWarnings } from '../public/tabcheck.js';

const settings = new alphaTab.Settings();

/** Returns { errors: string[], warnings: string[] } for a song body. */
export function checkBody(format, body) {
  if (format === 'alphatex') {
    const importer = new alphaTab.importer.AlphaTexImporter();
    importer.initFromString(body, settings);
    let score;
    try {
      score = importer.readScore();
    } catch (e) {
      return { errors: texErrors(e), warnings: [] };
    }
    return { errors: [], warnings: barWarnings(score) };
  }

  if (format === 'chordpro') {
    try {
      const song = new ChordSheetJS.ChordProParser().parse(body);
      const warnings = song.getChords().length ? [] : ['No chords found. Chords go in square brackets, like [G].'];
      return { errors: [], warnings };
    } catch (e) {
      const loc = e.location?.start;
      return { errors: [loc ? `Line ${loc.line}, col ${loc.column}: ${e.message}` : e.message], warnings: [] };
    }
  }

  return { errors: [`Unknown format "${format}"`], warnings: [] };
}
