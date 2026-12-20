# The app's design

An app made from this template can wear the design its app was published with in Pipelex Studio: the colours, the fonts, the shape of the page, the organization's logo, and the form and the result page designed for the method. `npm run design` (`make design`) reads that design from the Pipelex API, checks it, and writes it into the project as ordinary files under `src/design/`. An app is given its design once when it is made, and again whenever you run the command.

**From then on the design is the project's.** The app asks the API for nothing to draw itself, so it looks the same when the API is out of reach, and a design published later reaches it only when you run the command again and commit the result. Every file may be edited, and the command leaves an edited file alone.

## `npm run design`

|            |                                                                                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| npm        | `npm run design [-- --overwrite]`                                                                                                                                        |
| Make       | `make design [OVERWRITE=1]`                                                                                                                                              |
| Needs      | `PIPELEX_API_KEY`, from your shell, an env file or the Pipelex login, as `npm run dev` finds it; the key must belong to a person who may build in the method's workspace |
| Exit codes | `0` the app wears the published design, or there is none to wear; `1` the design could not be had, or was refused                                                        |

**The design is the one published with the app's first method**, the first entry of `METHODS` in `src/methods.ts`, found by its `catalogId`. A version in that id (`mt_…@3`) is left out, since a design is published with the method's app, whichever version the project runs. A method added later never changes the design, and the tabs of an app running several methods are all drawn in the first one's.

### When there is no design to write

The command says in one sentence why the app keeps the look it has, then what to do about it. It writes nothing in any of these cases.

| What the command finds                                                  | Exit code | What to do                                                                                      |
| ----------------------------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------- |
| The app has no method                                                   | `0`       | Add one, then run the command again                                                             |
| The first method is a bundle in the project, or a published package     | `0`       | Only a method of the Pipelex catalog has a published app: add the method by its catalog id      |
| The method has no published app                                         | `0`       | Publish its app in Pipelex Studio                                                               |
| The app was published without its design, as one published long ago was | `0`       | Publish it again in Pipelex Studio                                                              |
| No API key                                                              | `1`       | Put one in `.env.local`, or sign in with the Pipelex login                                      |
| The key's organization holds no such method                             | `1`       | Use a key of the organization that holds it                                                     |
| The method is being deleted                                             | `1`       | Its design goes with it                                                                         |
| The API is out of reach, or serves no design                            | `1`       | Check `PIPELEX_BASE_URL`                                                                        |
| The design is in a later version of its format                          | `1`       | Take `scripts/design.mts` and `scripts/lib/design*.mts` from the newest release of the template |
| The design does not pass the check below                                | `1`       | Publish the app again in Pipelex Studio                                                         |

## The files

| File in `src/design/`                    | What it is                                                                                                            |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `design.css`                             | The stylesheet: the design's colours, sizes and fonts for both themes, and the classes the page shell uses            |
| `Shell.tsx`                              | The page shell as a React component, `Shell`, and the card it draws around a form, `ComposerFrame`                    |
| `design.ts`                              | `DESIGN`, what the page reads beside them: the method, the name on the band, the logos, the fonts, the designed pages |
| `logo-light.*`, `logo-dark.*`            | The organization's logos                                                                                              |
| `form-layout.json`, `result-layout.json` | The designed form and the designed result page, as data                                                               |
| `written.json`                           | What the command last wrote, described below                                                                          |

An app that wears no design has the first three, holding the template's plain page, and `DESIGN` is `null`.

### A file you edited is never overwritten

`written.json` holds the SHA-256 of each file as the command last wrote it, taken over LF line endings for a text. A file whose digest no longer matches was edited, and so counts a file the command never wrote: the command leaves it alone, names it, and writes the others. `npm run design -- --overwrite` replaces edited files too. A file you deleted is written again. A logo or a layout the new design does without is removed, unless you edited it or kept a `design.ts` of your own, which may still name it.

**A `design.ts` you edited decides what the app wears.** The command then says that it wrote the published design, and that your file has the last word.

A run that is interrupted leaves a project that still builds, and the next one finishes the work: each file is replaced whole, `design.ts` after the files it names, and the record holds under `writing` what the run had set out to write.

Commit `written.json` with the files, and do not edit it. Prettier lays the files out as the command writes them, so `npm run format` changes nothing in them.

## What the command checks

A design is data that comes over the network and becomes the app's own source, so nothing in it is trusted, though the platform checks it too. The command reads it against a closed list of what a design may say (`scripts/lib/design-export.mts`) and refuses the whole design for one fault, before it writes anything:

- **The page shell** is made of `div`, `h1` and `p`, with a fixed list of `data-` attributes and `aria-hidden`, and places for the header, the title, the description, the cover, the methods and the form. Its classes hold only the characters of a Tailwind class, and call no function that loads something. Its size and depth are bounded.
- **The stylesheet** is read with a CSS tokenizer (`scripts/lib/design-css.mts`). It may use `@layer`, `@media` and `@container` and no other at-rule, it may not load anything (`url()`, `image-set()` and their kind), it holds no comment and no markup, a backslash may only spell a class name, every rule is complete, and it weighs at most 64 KB.
- **The fonts** are links to Google Fonts' `css2` stylesheets, and nothing else.
- **The logos** are PNG, JPEG, WebP or SVG files of at most 1 MB, whose bytes match the digest the design gives and begin as their type does. They are fetched over `https`, and over plain `http` only from an API on this machine, as the local stack hands them out.
- **The designed pages** weigh at most 320 KB together, and each must fit the method, as the next section says.

What passes is written as data. Every text of the design goes into the source as a quoted string, every file name is a constant of the command, and the command refuses a `src/design` that is a symbolic link, so nothing in a design can run as code or reach a file outside that directory.

**An SVG logo the app cannot be built with is left out**, and the rest of the design is written. Next reads the size of every picture the app imports, and its build fails on an SVG that gives none it can read. Such a file needs a `viewBox` of four numbers with spaces between them and neither `width` nor `height`, or both of those in numbers. The band then shows the organization's name, in both themes, and the command says how to mend the logo.

The tokenizer is `@csstools/css-tokenizer`, a development dependency with none of its own. A browser reads a stylesheet as tokens and not as text, so a search for `url(` misses `\75rl(`, which a browser reads as the same thing.

## How the page wears it

`src/components/AppPage.tsx` puts the methods in the shell and fills the shell's places: the app's name and description from `src/site.ts`, and a header holding the organization's band and, from the second method, the tabs.

**A shell draws two moments.** While a form is being filled in, most shells show the app's name large; once a run has started, they step back and leave the room to the result. Each method's form says which moment it is in with `useRunStarted(state.phase !== "idle")` (`src/components/MethodSlot.tsx`), and the page passes the moment of the method on screen to the shell as `composing`. A shell changes its classes and shows or hides its heading between the two, and never moves the methods, so what was typed stays. `<ComposerFrame>` wraps the form alone, and the run's status and the result stand outside it.

**The app's name is always on the page, as its one main heading.** A shell that leaves no place for it has it above the form, and once a run has hidden a shell's heading the name stays for a screen reader alone. A designed result page has a main heading of its own, so beside one the name is plain text.

**The band** carries the organization's logo, or its name when it has no logo, across the top of every shell but `embed`, which is drawn to lie on someone else's page. It is `src/components/BrandBand.tsx`, marked `data-brand-band` so that a shell with a band of its own can lay it there. A logo drawn for white alone sits on a small white tile in the dark theme, when the design says so. The logos are files of the app, so no browser asks the platform for them, and `next.config.js` serves an SVG under a content policy that lets it run nothing.

**The credit**, "Made with Pipelex", ends the page of an app that wears a design. An app with the plain look has neither band nor credit.

**The fonts come from Google Fonts.** The page links to the stylesheets `DESIGN.fonts` names, so a visitor's browser asks Google for them. To keep every request on your own host, serve the fonts yourself, empty that list, and name the families in `design.css`.

### The theme

**An app that wears a design follows the device's theme**, light or dark. The root layout marks `<html>` with `data-design`, which every rule of the design's stylesheet is scoped to, and a one-line script in the document's head adds the `dark` class before the page is first painted, so nobody sees the other theme flash by. `<DeviceTheme>` (`src/components/DeviceTheme.tsx`) then follows the device as it changes. A content policy that forbids inline scripts must allow that one.

An app with the plain look sets no theme class and stays light. A project that adds the `dark` class to `<html>` itself gets the whole page in dark.

### An app inside another site

**No site may show the app in a frame until you allow it**, whatever its shell. `next.config.js` sends `X-Frame-Options: DENY` with every page, because a site that frames an app can trick its visitors into clicking in it. The `embed` shell is drawn to lie in another site's page, so an app that wears it needs that site allowed by name. In `next.config.js`, replace the line

```js
{ key: "X-Frame-Options", value: "DENY" },
```

with a policy naming the site, or several with a space between them:

```js
{ key: "Content-Security-Policy", value: "frame-ancestors https://www.example.com" },
```

Keep no `X-Frame-Options` beside it, since that header can name no site, and never write `*`, which lets in every one.

**The app paints its own ground in the frame.** Its page has an opaque background, `--page`, so the frame is a panel in the design's page colour and the site's own background does not show through. To let it show, add this at the end of `design.css`:

```css
html[data-design],
html[data-design] body {
  background-color: transparent;
}
```

The app's text then lies on the site's background, so check that it reads there. A browser still paints an opaque ground when the frame and the site around it differ in color scheme, and the app follows the device's theme: on a site that is always light, a visitor whose device is dark sees a dark panel.

## The designed form and result

A method's app may be published with a form laid out for its inputs and a result page laid out for its output. Each is a tree of the form kernel's components (`@pipelex/mthds-form/generative`), which binds to the method's inputs and output by name. `RunInputsForm` and `RunResult` draw them in place of the plain form and the plain result, over the same values, so the method is handed the same inputs either way.

- **A designed form gives its inputs alone.** Its own headline, text, card and Run button are left out, because the shell, the card and the form around it already have them.
- **A designed result page replaces the plain one**, its download control and its JSON view included.
- **Both belong to the method the design was published with**, and the other methods of the app keep the plain ones.

**A designed page is drawn only if it fits the method.** It was made for one version of the method, and the project may hold another. The command checks it with the form kernel's `layoutCheck` against the contracts in `src/generated/`, and one that does not fit is left out: the plain form or result is shown in its place, and the command says what did not match. Move the project to the published version and run `npm run design` again to wear it. The page makes the same check when it draws, so regenerating the method's types never breaks the app, and a designed page that fails while drawing gives way to the plain one too.

## The colours a design sets

`src/app/globals.css` gives each colour a design sets a utility, and a value for an app that wears none.

| Variable                                  | Where it shows                                                                                    | Without a design                 |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------- |
| `--primary`, `--primary-foreground`       | The Run button and the kernel's primary controls, and the text on them                            | The form kernel's neutral ones   |
| `--link`                                  | The selected tab's underline, the run status's text, spinner and border, the kernel's accent text | `--primary`                      |
| `--selected`                              | The run status's background, the kernel's selected pills and toggles                              | `--muted`                        |
| `--app-header`, `--app-header-foreground` | The organization's band, and its name there                                                       | The page's own colours           |
| `--page`, `--page-foreground`             | The page behind everything, and the text on it                                                    | `#f8fafc`, and `#09090b` in dark |

`--link` is the accent as text, which reads on the page and on `--selected`. Never paint text in a raw accent colour.

## The colours of the app's own panels

The page heading, the run's details and cost, a failure's card and the empty state paint with tokens of the app's own, which `src/app/globals.css` sets once per theme. They are kept apart from the form kernel's tokens, so setting one never moves a control, and a design reaches them through the same names.

| Variable                        | Where it shows                                                                                |
| ------------------------------- | --------------------------------------------------------------------------------------------- |
| `--ink`, `--ink-muted`          | Text and secondary text, on the page and on the two fills below                               |
| `--surface`, `--subtle`         | A panel's fill, and a quieter fill inside one                                                 |
| `--danger`, `--danger-subtle`   | The text and the fill of a failure in the service or its deployment, or one that names nobody |
| `--warning`, `--warning-subtle` | The text and the fill of a failure someone can fix: the inputs, the method or the account     |
| `--doc-link`                    | The documentation link of a failure's next step                                               |

**To restyle the panels, set these variables**, in both themes. Every text reads at 4.5:1 or more on the fills it is drawn on, which `src/app/globals.test.ts` checks for both themes, so a colour that does not read fails the tests. Borders use the kernel's `--border`, or a share of the text's colour.

**A panel with a fill of its own that is not `--surface` carries `data-style-panel`**: the run's status, a failure's card and the cost report. The attribute tells a design that the text lies on the panel and not on the page behind it, so a design that recolours text for a coloured backdrop leaves the panel's text alone. Give it to any panel you add with such a fill.

**`--radius-control`, when set, is the corner of the fields and buttons**, through Tailwind's `rounded-md` and `rounded-sm`. Nothing sets it by default, and the corners then follow `--radius` as they do in the form kernel.

## Changing it in a project

Edit the files under `src/design/`: the colours and sizes in `design.css`, the structure in `Shell.tsx`, the logos and the fonts through `design.ts`. `src/lib/design.ts` says what each member of `DESIGN` does. To take the design off, set `DESIGN` to `null`, empty `design.css`, and write in `Shell.tsx` the page you want.

A method added before the template had page shells has a form that neither wraps itself in `<ComposerFrame>` nor calls `useRunStarted`: add both, as `npm run add-method` writes them, for the shell to draw its card and its second moment.

## Testing

`scripts/lib/fixtures/design/sample.mts` holds a small design for the tests, with hostile variants in `design-export.test.mts` and `design-css.test.mts`. `design.test.mts` covers the command, its refusals and edited files, and `scaffold-tree.test.mts` compiles and lints what it writes. The page's own tests are `AppPage.test.tsx`, `DesignedPages.test.tsx`, `DeviceTheme.test.tsx` and `layout.test.tsx`, each with a design of its own, so they pass whatever design the app wears.
