// A still copy of the screen as plain elements, for the page around the frame: comments can be attached to those, not to what is inside a frame.
/** The page asks with { nourish: 'copy' } and gets { nourish: 'screen', html, css, top, sheet }. `css` is made for an @scope rule. */
export function answerCopies() {
  addEventListener('message', (e) => {
    if (e.source === parent && parent !== window && e.data?.nourish === 'copy') parent.postMessage({ nourish: 'screen', ...copy() }, '*');
  });
}

function copy() {
  const css = [...document.styleSheets].flatMap((s) => [...s.cssRules]).map((r) => r.cssText)
    .filter((t) => !/^@(font-face|keyframes|view-transition|property)/.test(t) && !t.includes('::view-transition')).join('\n')
    .replace(/(^|[,{}\s]):root/g, '$1:scope').replace(/(^|[,}\n]\s*)(html|body)(?=[\s.,:{[])/g, '$1:scope');
  const what = 'input, textarea, select';
  const fields = [...document.body.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(what)];
  const body = document.body.cloneNode(true) as HTMLElement;
  // What was typed is not part of a copy by itself.
  [...body.querySelectorAll(what)].forEach((f, n) => {
    const from = fields[n]!;
    if (from instanceof HTMLTextAreaElement) f.textContent = from.value;
    else if (from instanceof HTMLSelectElement) [...f.children].forEach((o, i) => o.toggleAttribute('selected', i === from.selectedIndex));
    else {
      f.setAttribute('value', from.value);
      f.toggleAttribute('checked', from.checked);
    }
  });
  body.querySelectorAll('script, style, .start, dialog:not([open])').forEach((x) => x.remove());
  body.querySelectorAll('[id]').forEach((x) => x.removeAttribute('id'));
  body.querySelectorAll('a[href]').forEach((x) => { x.setAttribute('role', 'link'); x.removeAttribute('href'); });
  const sheet = document.querySelector('dialog[open] .inside, dialog[open]');
  return { html: body.innerHTML, css, top: scrollY, sheet: sheet?.scrollTop ?? 0 };
}
