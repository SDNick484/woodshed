// Placeholder for the Log page (#/log). The issue that builds the page replaces this file.
import { h } from '/lib.js';

export default function logView(view) {
  view.className = '';
  document.title = 'Log · Woodshed';
  view.replaceChildren(
    h(`<section>
      <div class="song-head"><div><h1>Log</h1><div class="sub">Your practice log and progress charts.</div></div></div>
      <p class="empty">Coming soon.</p>
    </section>`)
  );
}
