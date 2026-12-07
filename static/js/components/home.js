import { escapeHtml } from '../state.js';

export function renderQuayArtwork() {
  return `
    <figure class="quay-artwork">
      <img src="/images/lantern-quay-map.jpg" alt="Lanterns light a bridge between the quay’s waterfront shops and gardens" width="1536" height="1024" />
      <figcaption>Lantern Quay</figcaption>
    </figure>
  `;
}

export function renderHome(boot) {
  const canEnter = boot.world_session || boot.latest_introduction?.mutual_approved;
  const name = escapeHtml(boot.profile?.display_name || '');

  return `
    <section class="quay-split quay-home">
      <div class="quay-welcome-copy">
        ${name ? `<p class="quay-greeting">Welcome, ${name}.</p>` : ''}
        <h1>Make the first <br />move <span>together.</span></h1>
        <p>Find someone you’d like to meet. Your Wingmates use the profile details you approve to suggest something to do together.</p>
        <div class="quay-actions">
          <button class="btn btn-primary" data-action="go-find-wingmate">Browse profiles</button>
          <button class="btn btn-outline" data-nav="my-ai">Set up My AI</button>
          ${canEnter ? '<button class="btn btn-sage" data-action="enter-world">Visit Lantern Quay</button>' : ''}
        </div>
      </div>
      ${renderQuayArtwork()}
    </section>
    <section class="quay-guide" aria-label="How Wingmate works">
      <article><h2>Choose what to share</h2><p>Write a profile or bring one from your assistant. Review each field before sharing it.</p></article>
      <article><h2>Review the icebreaker</h2><p>See what the Wingmates noticed and which activity they suggest. Both people approve before meeting.</p></article>
      <article><h2>Play, then check in</h2><p>Try Bowling Together and Cosy Cinema. Heart-to-Heart gives each of you a private choice about continuing.</p></article>
    </section>
  `;
}
