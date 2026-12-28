// Writes the pages around the demo from the stories: a start page for people that also works without scripts, and the same as plain text for AI agents.
import { LIMITS, OVERALL, STORIES, type Story } from './stories.ts';

const REPO = 'https://github.com/wrthwhl/nourish';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const link = (s: Story) => `/?story=${s.id}`;
const feedback = (s?: Story) => `${REPO}/issues/new?template=feedback.yml${s ? `&title=${encodeURIComponent(`Feedback: ${s.title}`)}&story=${encodeURIComponent(s.title)}` : ''}`;

export const startPage = () => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="theme-color" content="#F2F5F1" media="(prefers-color-scheme: light)" />
    <meta name="theme-color" content="#0E1613" media="(prefers-color-scheme: dark)" />
    <title>Try Nourish</title>
    <meta name="description" content="A kitchen app for one person who cooks in batches. Try it with a made-up kitchen, in ${STORIES.length} short stories." />
    <link rel="icon" href="/icon.svg" type="image/svg+xml" />
    <link rel="alternate" type="text/markdown" href="/llms.txt" title="For AI agents" />
    <style>
      :root { --bg: #f2f5f1; --card: #fff; --ink: #14231d; --mute: #5a6a62; --line: #dce3db; --acc: #e5b80b; --on-acc: #1a1500; --teal: #0e6b62; color-scheme: light dark; }
      @media (prefers-color-scheme: dark) { :root { --bg: #0e1613; --card: #16211d; --ink: #e7efea; --mute: #9aaaa1; --line: #26352f; --acc: #f2c230; --teal: #4cc6b6; } }
      * { box-sizing: border-box; }
      body { margin: 0; background: var(--bg); color: var(--ink); font: 1rem/1.5 system-ui, sans-serif; }
      main { max-width: 640px; margin: 0 auto; padding: 32px 16px 64px; }
      header img { display: block; width: 88px; }
      h1 { font-size: 1.6rem; line-height: 1.2; margin: 12px 0 8px; }
      h2 { font-size: 1.15rem; line-height: 1.3; margin: 0 0 8px; }
      main > h2 { margin: 32px 0 8px; }
      p { margin: 0 0 10px; }
      a { color: var(--teal); }
      article { background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 16px; margin: 12px 0; scroll-margin-top: 12px; }
      .go { display: inline-flex; align-items: center; min-height: 48px; padding: 0 18px; border-radius: 12px; background: var(--acc); color: var(--on-acc); font-weight: 700; text-decoration: none; }
      summary { min-height: 44px; display: flex; align-items: center; color: var(--teal); font-weight: 700; cursor: pointer; }
      ul, ol { margin: 0 0 10px; padding-left: 20px; }
      li { margin: 4px 0; }
      .quiet { color: var(--mute); }
      :focus-visible { outline: 3px solid var(--teal); outline-offset: 2px; }
    </style>
  </head>
  <body>
    <main>
      <header>
        <img src="/icon.svg" alt="" />
        <h1>Try Nourish</h1>
        <p>A kitchen app for one person who cooks in batches: recipes, a weekly plan, the pantry, prep and a food log. Pick a story, try it in a made-up kitchen, and say what you think.</p>
      </header>
${STORIES.map((s) => `      <article id="${s.id}">
        <h2>${esc(s.title)}</h2>
        <p>${esc(s.situation)}</p>
        <p><b>Your goal:</b> ${esc(s.goal)}</p>
        <p><a class="go" href="${link(s)}" aria-label="Start: ${esc(s.title)}">Start</a></p>
        <details>
          <summary>Questions for afterwards</summary>
          <ol>${s.questions.map((q) => `<li>${esc(q)}</li>`).join('')}</ol>
          <p><a href="${esc(feedback(s))}">Give feedback on GitHub</a></p>
        </details>
      </article>`).join('\n')}
      <h2>Or just look around</h2>
      <p><a href="/?story=free">Open the app with a fresh kitchen</a></p>
      <h2>Afterwards</h2>
      <ul>${OVERALL.map((q) => `<li>${esc(q)}</li>`).join('')}</ul>
      <p><a href="${esc(feedback())}">Give feedback on GitHub</a> <span class="quiet">You need an account there, and what you write is public.</span></p>
      <h2>Good to know</h2>
      <ul>${LIMITS.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
      <h2>Are you an AI agent?</h2>
      <p>You are welcome to review it. Read <a href="/llms.txt">llms.txt</a>: how to go through the stories, and what a useful report has in it.</p>
      <p class="quiet"><a href="${REPO}">The code is on GitHub</a></p>
    </main>
  </body>
</html>
`;

/** `site` is where the demo is, empty for a copy in the repository. */
export const agentPage = (site: string) => `# Nourish: guide for reviewing it as an AI agent

> Nourish is a kitchen app for one person who cooks in batches: recipes, a weekly plan, the pantry, prep sessions and a food log. This demo runs completely in the browser with a made-up kitchen. People and AI agents are asked to try ${STORIES.length} short stories and say what they think.

## How to try it

**With a browser you can control** (best): open a story address below. A narrow window of about 390 × 844 shows it as on a phone. The page needs JavaScript and WebAssembly. Use the accessibility tree to find what to click, and a screenshot to judge what a person sees: the tree also lists what is folded away. The name of a box to tick can be in the element inside it. Give a page about two seconds after opening it, and look elements up again after a tap, because parts of the page are replaced. Every story address starts with a fresh kitchen. Going on from there, also by address or reload, keeps your changes.

**With a shell, without a browser**: run it on your own computer. The same made-up kitchen then has an API and an MCP connector, the way Claude uses the real app.

\`\`\`bash
git clone ${REPO}.git && cd nourish
npm ci && npm run demo      # needs Node 24, then http://localhost:3043
curl -s http://localhost:3043/api/kitchen
claude mcp add --transport http nourish-demo http://localhost:3043/mcp
\`\`\`

**Only able to read pages**: you cannot try the app. Say so in your report, and review the texts, the [pictures](${REPO}#readme) or the [code](${REPO}) instead. Do not describe screens you have not seen.

## What is different from the real app

${LIMITS.map((l) => `- ${l}`).join('\n')}

## The stories

Do them one after the other. Try to reach the goal as the person would, before you look at the code.
${STORIES.map((s, i) => `
### ${i + 1}. ${s.title}

- Address: ${site}${link(s)}
- Situation: ${s.situation}
- Goal: ${s.goal}
- Done when: ${s.done}
${s.questions.map((q) => `- Question: ${q}`).join('\n')}
`).join('')}
Free look around: ${site}/?story=free

## After all stories

${OVERALL.map((q) => `- ${q}`).join('\n')}

## What a useful report has in it

A step is one tap or one entry a person would make. Looking, waiting and searching do not count.

Only what you saw. Keep facts and opinions apart: an agent does not get hungry, tired or impatient, so mark guesses about people as guesses.

\`\`\`markdown
# Review of Nourish
Reviewer: <model or tool>, <how you tried it: browser, connector, only reading>, <window size>, <date>

## Stories
| Story | Reached the goal? | Steps taken | Wrong turns |
|---|---|---|---|

## Findings, most important first
### <short title>
- Kind: bug / hard to find / hard to understand / missing / works well
- Story and page: <story, address>
- What I did:
- What I expected:
- What happened:
- How sure I am: seen twice / seen once / a guess

## Answers to the questions

## What I could not check
\`\`\`

## Where the report goes

Give it to the person who asked you. If they want it published and you can use GitHub, open an issue at ${REPO}/issues/new?template=feedback.yml. It is public, so leave out anything private about them, and ask them first.
`;
