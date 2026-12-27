// "Eaten: Lentil bowl. Undo", for a few seconds after something was ticked.
import { useEffect, useState } from 'preact/hooks';
import { Link } from './nav.tsx';

const SHOWN = 7000;
type Offer = { text: string; undo: () => Promise<string | void>; /** Where a meal can be corrected. */ change?: string };
let offer: Offer | undefined;
let redraw = () => {};

/** `undo` gives back what went wrong, or nothing. A newer offer replaces this one. Gone again when `saved` turns out false. */
export function offerUndo(text: string, saved: Promise<unknown>, undo: Offer['undo'], change?: string) {
  const mine = (offer = { text, undo, change });
  redraw();
  void saved.then((ok) => {
    if (ok || offer !== mine) return;
    offer = undefined;
    redraw();
  });
}

export function Undo() {
  const [, again] = useState(0);
  const [state, setState] = useState<{ of?: Offer; busy?: boolean; problem?: string }>({});
  redraw = () => again((n) => n + 1);
  const mine = state.of === offer ? state : {};
  useEffect(() => {
    if (!offer || mine.busy) return;
    const now = offer;
    const t = setTimeout(() => { if (offer === now) { offer = undefined; redraw(); } }, SHOWN);
    return () => clearTimeout(t);
  }, [offer, mine.busy, mine.problem]);
  if (!offer) return null;
  const now = offer;
  const undo = async () => {
    setState({ of: now, busy: true });
    const problem = await now.undo();
    if (!problem && offer === now) offer = undefined;
    setState({ of: now, problem: problem || undefined });
  };
  return (
    <div class="undo" role="status">
      <span>{mine.problem ?? now.text}</span>
      {!mine.problem && now.change && <Link to={now.change} aria-label="Change amounts">Amounts</Link>}
      {!mine.problem && <button disabled={mine.busy} onClick={undo}>Undo</button>}
    </div>
  );
}
