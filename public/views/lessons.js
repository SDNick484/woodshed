// Placeholder for the Lessons page (#/lessons). The issue that builds the page replaces this file.
import { h } from '/lib.js';

export default function lessonsView(view) {
  view.className = '';
  document.title = 'Lessons · Woodshed';
  view.replaceChildren(
    h(`<section>
      <div class="song-head"><div><h1>Lessons</h1><div class="sub">Notes from your lessons.</div></div></div>
      <p class="empty">Coming soon.</p>
    </section>`)
  );
}
