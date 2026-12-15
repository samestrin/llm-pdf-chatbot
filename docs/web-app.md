# Using the web app

Open <http://localhost:8080> (`FRONTEND_PORT`) once the stack is up.

![Uploading a PDF and watching it ingest](img/upload.png)

## Documents and collections

- The documents panel shows a spinner while it loads the collections.
- One "Collection" picker at the top of the panel sets the active collection: uploads, the sample button and dropped files go into it, and the chat asks in it (the chat shows "Asking in" and its name). "New collection…" in the picker shows a name field; the next upload creates that collection. When the active collection disappears (its last document was deleted), the picker moves to the first collection, or `default`.
- An empty collection left over from before shows a "Remove empty collection" button, which asks first.
- Drop a PDF anywhere on the documents panel to upload it (the panel is highlighted while a file is dragged over it), or choose one with the file button, which uploads it at once. A dropped file that is not a PDF is turned down with a message and nothing is uploaded.
- In the empty documents panel, **Try a sample PDF** uploads a small sample PDF into the active collection.
- Each document shows its file name on one line, cut with an ellipsis when it is long (the whole name is in its tooltip), a small Delete button that asks first, and one status line ("Ready: 3 pages"). Clicking the name opens the PDF in the viewer at its first page. The read-only sample of a public demo has no Delete button.
- Before any document is uploaded, both the panel and the chat say what to do first: upload a PDF, then ask about it.
- A document still queued or being read shows its progress and a note that it can be asked about once it is ready, and the chat names the documents of the active collection that answers still leave out.
- A failed load or upload shows the reason with a Retry button; Retry upload sends the same file to the same collection again.
- The page says nothing about the backend while it is up; when the health check fails it says "Backend is down" under the page title.

## Asking

In a public demo, a visitor who types their own key gets a **Model** list under the key row: the provider's chat models from `POST /models`, the server's default pre-selected and marked "(recommended)". An **Other model** field below it is used instead when filled; the server checks the typed model against the provider's list before any model call and refuses one the provider does not list (`model_not_listed`). If the list cannot be read, the **Other model** field is shown alone and says so: left empty, the answer uses the default; a typed model is refused (`model_list_unavailable`) until the list can be read again. The choice goes with each question as `X-Model-Name`, is kept for this visit only and is never stored. A demo code shows no picker: it answers with the server's model.

When the active collection holds the sample PDF, a few questions it answers show as chips above the question box (from `frontend/public/samples/questions.json`); clicking one asks it. In a public demo with no key or code saved, the click puts the question in the box and moves the focus to the key field of the **Model access** panel at the top of the page.

Type a question and press **Ask** (or Enter; Shift+Enter starts a new line). The question is asked in the active collection. The answer streams in under a short line that says where it was found, and every claim carries a citation chip with the page it came from.

![A streamed answer with citation chips](img/answer.png)

- An answer that cites one document names it once, in the line above the claims ("Found in lease.pdf, pp. 1–3", built from the claims, so it never names a page no claim cites). An answer that cites several lists them as numbered sources under the answer, and each chip carries its source's number (`2 · p. 1`). Refusal passages and deep-mode steps use the same short form.
- An answer the documents do not support is shown as "Not in your documents", with the closest passages the search found (file, page and text), or a note that none came close.
- An answer is never left blank: an error from the backend, a request that fails, a stream that ends before its final event and an answer that finishes with nothing in it are each shown as an error, and an answer stopped with the Stop button says it was stopped. If the model cannot be reached, the error says so and names `LLM_BASE_URL` as the setting to check.
- A failed answer has a Retry button that asks the same question again in its place, in the collection and mode it was first asked in.
- A finished answer ends with its details line: the time the server measured, the provider and the model, and its cost when the backend could work it out, for example `Answered in 9.0 s · Synthetic · syn:small:text · $0.0004`. The time reads `under 1 s` below one second, with one decimal under 10 s and in whole seconds above. A demo-code answer names `Demo code` as the provider and the model the gateway used. An unknown cost is left out, never shown as $0.
- Model, quote, passage and file-name text is always shown as plain text, never as markup.

![The cited answer, each claim with its citation chip](img/citation.png)

## Deep mode

The "Deep mode" switch beside the question box asks in deep mode (see [How it works](how-it-works.md#deep-mode)). While it is on, a note says before the run that deep mode uses the reasoning model and is slower and can cost more. Each step is listed under the answer as it arrives, in order, with the pages its search found (or "no pages found"), and the steps stay after the answer. When the run is done, its details line is shown (time, provider and model), with its cost when it is known (no cost is shown when it is `null`, never $0); a run that ends in an error shows the error and no cost.

## Citation viewer

Each claim has a citation chip with its page (`p. 3`). The chip's tooltip is its quote, and its accessible name is the file name and page. Clicking it opens that page of the stored PDF with the quote highlighted; when the quote cannot be found on the page, the page still opens with a "Quote not located on this page." notice and the quote beside it (details in [How it works](how-it-works.md#citation-viewer)). While the page opens, the viewer says so; a PDF that cannot be opened shows the reason with a Retry button. **Previous page** and **Next page** move through the document; the quote is highlighted on the cited page only.

## Themes and layout

The page follows the system light or dark scheme (`prefers-color-scheme`). The theme button in the header overrides it: it reads "Dark theme" in the light theme and "Light theme" in the dark one. The choice is saved in `localStorage` (key `theme`) and kept on reload. The colours, type sizes, spacing, radii, shadows and focus ring all come from one set of design tokens in `frontend/src/theme.css`, and text passes WCAG AA contrast in both themes. `frontend/src/theme.test.ts` pins the shared tokens to the demo shell spec table and fails on any spacing value written outside the tokens.

The page fits 360 px phones to desktops without sideways scrolling: on a desktop the documents panel sits beside the chat; on a phone it stacks above it, and the empty-state text and question box stay in the panel's normal flow. While reading answers on a phone the question box stays at the bottom of the screen, and the PDF viewer fills the screen. Every page ends with a footer: the copyright line `© 2025–<year> Sam Estrin · MIT License` — where **MIT License** links to the repo's LICENSE on GitHub (`https://github.com/samestrin/llm-pdf-chatbot/blob/main/LICENSE`), the only external URL in the page — and a `Footer` nav with the **API** link (`/api/docs`) — one row from 768 px up, a centred column below it.

![The page at phone width](img/phone.png)

## Keyboard and screen readers

The page works from the keyboard alone. The first Tab reaches a "Skip to chat" link. The page has a sticky 56 px header bar (the logo and name `PDF Chat`, a `Main` nav with `Chat` and `API` from 768 px up, and the theme button; below 768 px a **Menu** button after the theme button opens the same nav under the bar, and Escape closes it and returns focus to the button), then `main` with the page title and its tagline on one row (the tagline wraps under the title on a phone), in a public demo the open `Model access` key panel, the documents sidebar (`aside`) and the chat, and a footer with the copyright line and the `Footer` nav. The content is at most 76rem (1216 px) wide. Enter asks the question and Shift+Enter starts a new line. A streamed answer is read out as it arrives (`aria-live="polite"`). A citation opens the viewer with focus inside it. Tab and Shift+Tab stay in the viewer, and Escape closes it and returns focus to the chip, or to the document name it was opened from. Every control shows the focus ring, and with `prefers-reduced-motion: reduce` nothing animates.

`frontend/e2e/a11y.spec.ts` runs axe over the empty, loaded-chat and viewer-open screens in both themes and fails on any serious or critical violation. It also runs a keyboard-only upload, ask, open and close.
