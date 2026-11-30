// Placeholder for the Practice page (#/practice). The issue that builds the page replaces this file.
import { h } from '/lib.js';

export default function practiceView(view) {
  view.className = '';
  document.title = 'Practice · Woodshed';
  view.replaceChildren(
    h(`<section>
      <div class="song-head"><div><h1>Practice</h1><div class="sub">The daily routine timer.</div></div></div>
      <p class="empty">Coming soon.</p>
    </section>`)
  );
}
