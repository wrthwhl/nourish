// The top line of the pages. Artwork: graphics/.
import type { ComponentChildren } from 'preact';
import { swap } from './nav.tsx';

export const Bowl = () => <img class="bowl" src="/bowl.svg" alt="" width="40" height="32" />;

/** The bowl and the title of a main page. */
export const Title = ({ children }: { children: ComponentChildren }) => <div class="top"><Bowl /><h1>{children}</h1></div>;

/** The title with a line below it, and arrows to the page before and after. */
export const Turn = ({ title, small, what, before, after, bowl }: { title: string; small?: string; what: string; before: string; after: string; bowl?: boolean }) => (
  <div class="top">
    {bowl && <Bowl />}
    <h1>{title}{small && <small>{small}</small>}</h1>
    <div class="turn">
      <button aria-label={`${what} before`} onClick={() => swap(before, 'back')}>‹</button>
      <button aria-label={`${what} after`} onClick={() => swap(after)}>›</button>
    </div>
  </div>
);
