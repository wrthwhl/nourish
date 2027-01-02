# Nourish inside another page

The whole app with a made-up kitchen, in a frame: for a blog post, a review or a test. It needs no server of its own and no internet, and every start is a new kitchen.

1. `npm run demo:page` builds it into `demo/page-dist`.
2. Copy that folder next to your page, for example as `nourish/`. Any web server will do. Opened as a file, browsers block it.
3. Add a frame. Its name says what it shows:

```html
<iframe name="week" src="nourish/index.html" title="The week in Nourish" width="390" height="760"></iframe>
```

## What it shows

The name is a state from [`states.ts`](states.ts), such as `today`, `week`, `cooking`, `weigh`, `receipt` or `pantry`. Each one says there what it is about. It can also hold more, in the form `state=week&at=2027-03-05T09:00`:

| Option | Means | Without it |
| --- | --- | --- |
| `state` | what is prepared, tapped and typed before it is shown | `today` |
| `at` | day and time in Switzerland when it starts. The clock goes on from there | `2027-01-01T18:00` |
| `ate` | meals of that day already eaten: `breakfast,coffee,lunch,snack,dinner`, or empty | all but dinner |
| `path` | the page of the app, such as `/stock` | the page of the state |

The states are made for the default day. Some tap on foods that another day may not have, so with `at` use `state=today` and a `path`, or try it out.

If you cannot name the frame, put the same after a `#` in its address: `nourish/index.html#week`. To show something else, load the frame again.

## Messages

The frame tells the page around it with `postMessage`:

- `{ nourish: 'ready' }`: the state is reached. Until then you may want to cover the frame.
- `{ nourish: 'failed', why }`: for example an unknown state.

Send it `{ nourish: 'copy' }` to get a still copy of the screen as `{ nourish: 'screen', html, css, top, sheet }`. Put it into an element and its `css` into `@scope (.that-element) { … }`. Useful where people comment on parts of a page, because they cannot do that inside a frame.

## Good to know

- Claude is made up here: its answers show how the app works, not how good they are.
- It clears what the browser stored for the address it runs on (`localStorage`). Do not put it on the address of something else that stores data there.
- Reminders, speech and the Migros list need the real app.
