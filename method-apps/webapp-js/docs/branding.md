# The organization's branding

An app made from this template wears a branding kit of the organization its API key belongs to: the logo in a band across the top of the page, the kit's colours on the Run button, the tabs and the run status, and a "Made with Pipelex" credit at the end of the page. An organization keeps several kits, one of them its default, and an app on the Pipelex platform may be given another kit through its design draft; this app wears the kit its first method's app wears there, which falls back to the kit that method's own branding still names, then the workspace's default kit, then the organization's default. An admin sets the kits once, in the organization's settings on the Pipelex platform, and every app the team runs picks a change up within a minute, with nothing to configure in the app.

## Which kit the app wears

**The app wears the kit its first method's app wears.** A method scaffolded from a catalog id (`mt_…`) carries that id in its registration, `catalogId` in `src/methods.ts`, which the scaffold reads from the method's `method.json`; the app asks the platform for that method's kit with the SDK's `getMethodBrandingKit` (`GET /v1/methods/{id}/branding/kit`), whose `kit` is the kit the method's surfaces wear: the kit its app was given through its design draft, else the kit the method's own branding still names, else its workspace's default kit, else the organization's default. The step through the method's own branding goes away when the platform retires per-method branding. The app reads that `kit` and never the answer's top-level `kit_id`, a field the platform retires. The route takes a Builder of the method's workspace, so with a `runner`'s key the read is refused and the app renders unbranded. A version pinned in `method.json` (`mt_…@3`) is dropped, since the kit belongs to the method's app, whichever version runs. The first method is the one the app was made for; a method `make add-method` adds later never changes the kit, and the tabs of an app running several methods all wear the first one's. When the first method is a bundle or a published address, it has no catalog id to ask with, so the app reads the organization's default kit with `getBranding` (`GET /v1/branding`). An organization with no kit at all answers no kit, and the app renders unbranded.

An app is given its kit through its design draft on the Pipelex platform, and this app picks a change up within a minute, as it does a change to the kit itself.

## Branded or not

**An app is branded when its organization has set at least one logo or one colour**, in either colour set. The organization's name alone brands nothing, since every organization has one. An unbranded app renders no band, no colours of its own and no credit: its page is the template's page, with the Run button, the tabs and the run status in the form kernel's neutral colours.

**Branding never stops the app.** A read that fails, that the API refuses, that cannot even start because the client is misconfigured, or that takes longer than three seconds keeps the branding the last successful read returned, so a brief outage of the API changes nothing a person sees, and the logos stay served. When no read has succeeded yet, the page renders unbranded. Either way the server logs the reason once, with a line starting `[pipelex] branding not read,`, rather than on every page view, and tries again after fifteen seconds. A deployment whose API serves no branding, such as a self-hosted runner, therefore runs exactly as it did, with that one line in its log. With no `PIPELEX_API_KEY` configured, nothing is read at all.

## Where it comes from

`src/app/page.tsx` renders per request, never at build time, because the branding is read with the deployment's key, which a build does not have, and because a team that changes its logo should not need to redeploy. It reads the branding with `readAppBranding` (`src/lib/brandingRead.ts`), which calls the SDK's `getMethodBrandingKit(id)` for the first method's catalog id, or `getBranding()` when it has none ([above](#which-kit-the-app-wears)), and keeps the answer in the server's memory for a minute, and a failure for fifteen seconds, so one read serves every page view in that window and concurrent views share the read in flight. A read that outlasts the three-second wait still lands: the page that stopped waiting rendered without it, and the next one wears the answer. Only the newest read may keep its answer, so a read given up on that settles after a newer one never overwrites it.

`brandingFromApi` (`src/lib/branding.ts`) turns the kit into what the page paints, whichever route answered it, since both carry the same branding fields. It takes the answer as untrusted JSON and keeps only what it can use: a colour that is not `#rrggbb` counts as unset, and a logo whose description is incomplete (no `pipelex-storage://` reference, no digest, an unknown type or no positive size) is left out. The dark colour set is resolved colour by colour, each role taking its dark value and otherwise its light one.

## The colours

An organization sets up to three colours per theme: the button colour (`action`), an accent, and a header colour. None of them is painted as given. Each theme's three seeds go through `deriveBrandRoles` (`src/lib/brandRoles.ts`), against that theme's page colour, and the roles it answers are written onto the template's CSS variables by `brandStyleSheet` (`src/lib/brandStyle.ts`), as a `<style>` the page renders once the team set any colour: the light set under `:root` and the dark set under `.dark`, a theme whose team set nothing getting no rule.

**The derivation is the app's own copy.** `src/lib/brandRoles.ts` is the seed derivation the form kernel exported from its `./brand` entry up to `@pipelex/mthds-form` 0.42.3, narrowed to what this app calls; the kernel dropped that entry in 0.43.0 and leaves branding to its hosts, so the app carries it and `brandRoles.test.ts` pins its guarantees. The Pipelex Studio's own derivation has since diverged from it (neutrals tinted by the brand's hue and the design-system checker's repairs), which a template does not need.

| Role              | Variable                  | Where it shows                                                                                    | Written when                                        |
| ----------------- | ------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| The button colour | `--primary`               | The Run button and the kernel's primary controls                                                  | The button colour is set                            |
| Its text          | `--primary-foreground`    | Black or white, whichever reads on the button                                                     | The button colour is set                            |
| The accent's ink  | `--link`                  | The selected tab's underline, the run status's text, spinner and border, the kernel's accent text | The accent, or the button colour it follows, is set |
| The selected fill | `--selected`              | The run status's background, the kernel's selected pills and toggles                              | The accent, or the button colour it follows, is set |
| The focus         | `--ring`                  | The focus every kernel control draws, in the accent's ink                                         | The accent, or the button colour it follows, is set |
| The header colour | `--app-header`            | The band behind the logo                                                                          | The header colour is set                            |
| Its text          | `--app-header-foreground` | The organization's name in the band, when no logo loads                                           | The header colour is set                            |

**`--link` is the accent's ink, never the raw accent.** The derivation darkens or lightens the accent until it reads as text at 4.5:1 on the page and on the selected fill, so an amber accent on the light page becomes a deeper amber, and anything painted with `text-link` reads whatever accent the team picked, on the page and on `bg-selected` alike. `--ring` takes the same ink, so a focused control is outlined in the team's accent and its outline stands out from the page. The same holds for every text variable on its background, in both themes, which `src/lib/brandStyle.test.ts` checks across a sweep of seeds. An unset accent follows the button colour, so a team that set only a button colour gets links and a selected fill in that colour's hue. The shadcn `--accent` variable is never touched: in the kernel's contract it is the neutral hover fill, not a brand colour.

**A colour the team did not set writes nothing**, so the template's own token stays there. A team that set no button colour keeps the template's `--primary`, the kernel's neutral one; a team that set neither an accent nor a button colour keeps the template's link ink, selected fill and focus ring; a team that set no header colour gets the page itself as the band; and a team that set logos and no colour at all renders no `<style>`. Each variable falls back, in `src/app/globals.css`, to what an unbranded app shows, so the utilities that read them (`text-link`, `border-link`, `bg-selected`, `bg-app-header` and the rest) work on a page that defines none, and `--ring` keeps the value the kernel's `theme.css` gives it.

The two page colours, `#f8fafc` in light and the kernel's `#09090b` in dark, are declared twice on purpose: as `--page` in `globals.css`, which paints the page, and as `PAGE_COLORS` in `brandStyle.ts`, which the derivation measures against. A test holds the two to each other.

**The template sets no dark class itself.** A project that adds one, on `<html>`, gets the whole page in dark: the dark page colour, the dark colour set, the form kernel's controls and the app's own panels.

## The colours of the app's own panels

The page heading, the run's details and cost, a failure's card and the empty state paint with tokens of the app's own, which `src/app/globals.css` sets once per theme. They are kept apart from the form kernel's tokens, so setting one never moves a control, and the organization's colours above never touch them, but for the documentation link.

| Variable                        | Where it shows                                                                                 |
| ------------------------------- | ---------------------------------------------------------------------------------------------- |
| `--ink`, `--ink-muted`          | Text and secondary text, on the page and on the two fills below                                |
| `--surface`, `--subtle`         | A panel's fill, and a quieter fill inside one                                                  |
| `--danger`, `--danger-subtle`   | The text and the fill of a failure in the service or its deployment, or one that names nobody  |
| `--warning`, `--warning-subtle` | The text and the fill of a failure someone can fix: the inputs, the method or the account      |
| `--doc-link`                    | The documentation link of a failure's next step, when no accent or button colour sets `--link` |

**To restyle the panels, set these variables**, in both themes. Every text reads at 4.5:1 or more on the fills it is drawn on, which `src/app/globals.test.ts` checks for both themes, so a colour that does not read fails the tests. Borders use the kernel's `--border`, or a share of the text's colour.

**A panel with a fill of its own that is not `--surface` carries `data-style-panel`**: the run's status and a failure's card. The attribute tells a design that the text lies on the panel and not on the page behind it, so a design that recolours text for a coloured backdrop leaves the panel's text alone. Give it to any panel you add with such a fill.

**`--radius-control`, when set, is the corner of the fields and buttons**, through Tailwind's `rounded-md` and `rounded-sm`. Nothing sets it by default, and the corners then follow `--radius` as they do in the form kernel.

## The logo

The band tries the wide logo first, since it is the one drawn for a header, then the square one, then sets the organization's name as a one-line wordmark, or the app's own title when the organization's name is blank. A logo that fails to load falls to the next, so a broken image never shows. Its box is sized from the logo's recorded shape before the image arrives, so the band does not shift when it does. In the dark theme, when the organization has no header colour in either set, the band is the dark page and most logos are drawn for white, so the logo sits on a small white tile; with a header colour, it sits on that colour in both themes, undecorated.

**The browser never sees the logo's storage link.** Each logo is served from the app's own origin at `/api/branding/logo/<sha256>` (`src/app/api/branding/logo/[sha256]/route.ts`), named by the SHA-256 of its bytes. The route serves only the current logos of the kit the app wears, read as the page reads it, and answers `404` for any other digest; it reads the bytes through the SDK's `fetchArtifact`, at most 1 MiB within fifteen seconds, checks them against the digest, and keeps them in the server's memory under it. A changed logo has a new digest and therefore a new URL, so the response is cached for a year as immutable, and a browser revalidating answers `304` against its tag. The type served is the one the platform read from the file's own bytes, never the store's, with `nosniff`, and an SVG is sandboxed by a content policy, as the assets route does for a document-capable type. A logo the route cannot fetch, or whose bytes do not match their digest, answers `502` with a code naming why, and the band falls back.

Like the assets route, the logo route is unauthenticated, which fits a single-tenant app: it shows anyone who can reach the app the logos the app already shows them, and nothing else.

## The credit

A branded app ends its page with "Made with Pipelex", a link to pipelex.com that opens in a new tab and says so to a screen reader. It is meta text in the page's muted colour, after the methods, never a fixed bar. An unbranded app shows none.

## Changing it in a project

The pieces are the project's own files once it is made, so a change is an edit: `src/components/AppPage.tsx` composes the page, `BrandBand.tsx` the band and `MadeWithPipelex.tsx` the credit. A project that wants none of it renders `<AppPage branding={null} />` in `src/app/page.tsx` in place of the read, which gives the unbranded page and calls nothing, and can then drop the `connection()` call so the page renders at build time again.

## Testing

`src/test/fixtures/branding.ts` holds an unbranded and a branded answer of `GET /v1/branding`, with two tiny logos whose digests are real, for the tests of the read (`brandingRead.test.ts`, mocking `@/lib/pipelexClient` and `@/methods`, so each test chooses whether the first method has a catalog id), of the logo route (`route.test.ts`), of the derivation and the stylesheet (`branding.test.ts`, `brandStyle.test.ts`) and of the page (`AppPage.test.tsx`, `BrandBand.test.tsx`).
