// The top line of the pages.
import type { ComponentChildren } from 'preact';
import { swap } from './nav.tsx';

/** The title of a main page. */
export const Title = ({ children }: { children: ComponentChildren }) => <div class="top"><h1>{children}</h1></div>;

/** The title with a line below it, and arrows to the page before and after. */
export const Turn = ({ title, small, what, before, after, children }: { title: string; small?: string; what: string; before?: string; after?: string; children?: ComponentChildren }) => (
  <div class="top">
    <h1>{title}{small && <small>{small}</small>}</h1>
    {children}
    <div class="turn">
      <button aria-label={`${what} before`} disabled={!before} onClick={() => swap(before!, 'back')}>‹</button>
      <button aria-label={`${what} after`} disabled={!after} onClick={() => swap(after!)}>›</button>
    </div>
  </div>
);
