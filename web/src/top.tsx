// The top line of the pages.
import type { ComponentChildren } from 'preact';
import { swap } from './nav.tsx';

/** The title of a main page. */
export const Title = ({ children }: { children: ComponentChildren }) => <div class="top"><h1>{children}</h1></div>;

/** The title with a line below it, and arrows to the page before and after. */
export const Turn = ({ title, small, what, before, after, turn, children }: { /** A swipe turns this page. Then the arrows are only there for screen readers and the keyboard. */ turn?: (by: 1 | -1) => void; title: string; small?: string; what: string; before?: string; after?: string; children?: ComponentChildren }) => (
  <div class="top">
    <h1>{title}{small && <small>{small}</small>}</h1>
    {children}
    <div class={`turn ${turn ? 'unseen' : ''}`}>
      <button aria-label={`${what} before`} disabled={!before} onClick={() => (turn ? turn(-1) : swap(before!, 'back'))}>‹</button>
      <button aria-label={`${what} after`} disabled={!after} onClick={() => (turn ? turn(1) : swap(after!))}>›</button>
    </div>
  </div>
);
