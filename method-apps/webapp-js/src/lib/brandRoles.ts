/**
 * Up to three seed colours in, the colour roles a page paints with out.
 *
 * This is the app's own copy of the seed derivation `@pipelex/mthds-form`
 * exported from its `./brand` entry up to 0.42.3, taken when the kernel gave
 * branding back to its hosts. It is the kernel's v0.42.3 derivation, narrowed
 * to what this app calls (no extra surfaces under the accent ink), and the
 * Pipelex Studio's own derivation has since diverged from it (neutrals tinted by
 * the brand's hue and the design-system checker's repairs), which a template
 * does not need. `brandStyle.ts` maps the roles onto this app's tokens;
 * `docs/branding.md` says where the colours come from.
 *
 * A team brands its pages with at most three colours, each optional, each a
 * `#rrggbb` a person picked: the button colour (`action`), the accent
 * (`accent`) and the header band (`header`). A person picks a colour for how
 * it looks, never for how text reads on it, so nothing here assumes a seed is
 * readable. What this derives is everything a page needs around the seeds,
 * with every text role readable by construction:
 *
 * - **Fills are the seeds, exactly.** `action`, `accent` and `header` come
 *   back as they were given, in lower case, so the button and the band are the
 *   colours the person chose.
 * - **Text on a fill is pure black or pure white**, whichever contrasts more
 *   (`onAction`, `onHeader`). One of the two reaches at least 4.58:1 on any
 *   colour, so every label clears WCAG AA. Only the two extremes carry that
 *   guarantee: a warm near-black or an off-white falls below 4.5:1 on some
 *   mid-tone, so no other colour is ever returned for text.
 * - **The accent as text is ink** (`accentInk`): the accent with its hue and
 *   saturation kept and its lightness moved toward the page's extreme, darker
 *   on a light page and lighter on a dark one, just until it reads at 4.5:1 on
 *   the page and on the pale accent fill. An accent that already reads is its
 *   own ink.
 * - **The pale accent fill** (`accentFill`) is the accent laid over the page
 *   at a low strength: a pale tint on a light page, a deep one on a dark page.
 *
 * **An unset seed produces no role**, so the app keeps its own token for
 * whatever the team left unset. The one seed that reaches further is the
 * button colour, which the accent follows when the accent is unset, so a red
 * button never sits beside links in another hue. With no seed at all, there is
 * no colour role to return.
 *
 * The page colour is an argument because every text role is measured against
 * it: the app renders a light and a dark theme, and calls this once per theme
 * with that theme's page colour and seeds. `resolveDarkSeeds` is the rule for
 * a dark set that falls back, colour by colour, to the light one.
 */

/** WCAG AA for text: the ratio every text role reaches on its background. */
const MIN_CONTRAST = 4.5;

/**
 * How strongly the accent is laid over the page to make the pale accent fill:
 * the same order as a control's `bg-primary/10` and `bg-primary/15` tints.
 */
const ACCENT_FILL_STRENGTH = 0.12;

/**
 * How many halvings the searches below run. Thirty-two pins a lightness far
 * below the step a byte can express, so the result is the first colour that
 * reads, to the byte.
 */
const SEARCH_STEPS = 32;

/** An opaque sRGB colour, each channel from 0 to 1. */
export interface SrgbColor {
  colorSpace: "srgb";
  components: [number, number, number];
  alpha: number;
}

/**
 * Up to three seed colours, each `#rrggbb` in any case, or unset. `null` and
 * `undefined` both mean unset, so the app can pass a team's stored colours as
 * they arrive.
 */
export interface BrandSeeds {
  /** The button colour: the run button, every main button, the selected state of a pill. */
  action?: string | null;
  /** The accent: links, the active tab, the upload area on hover, progress. */
  accent?: string | null;
  /** The band across the top of the page, behind the logo. */
  header?: string | null;
}

/** Text on a fill: only the two colours that read on every fill. */
export type TextOnFill = "#000000" | "#ffffff";

/** The button colour's roles, present when the button colour is set. */
interface ActionRoles {
  /** The button colour, as a fill. Never text. */
  action: string;
  /** Text and icons on the button colour. */
  onAction: TextOnFill;
}

/** The accent's roles, present when the accent or the button colour it follows is set. */
interface AccentRoles {
  /** The accent, as a fill: an active tab's underline, a progress bar. Never text. */
  accent: string;
  /** A pale accent fill (deep on a dark page), behind accent ink: a pill, a badge. */
  accentFill: string;
  /** The accent as text, reading at 4.5:1 or more on the page and on `accentFill`. */
  accentInk: string;
}

/** The header band's roles, present when the header is set. */
interface HeaderRoles {
  /** The header band, as a fill. */
  header: string;
  /** Text on the header band: the back link, a wordmark. */
  onHeader: TextOnFill;
}

/** A group of roles that is either all there or not there at all. */
type Absent<Roles> = { [Role in keyof Roles]?: never };

/**
 * The colours a page paints with, each `#rrggbb` in lower case. The roles come
 * in groups, each present whole or absent whole: checking one role of a group
 * (`roles.action !== undefined`) narrows the rest of it.
 */
export type BrandRoles = (ActionRoles | Absent<ActionRoles>) &
  (AccentRoles | Absent<AccentRoles>) &
  (HeaderRoles | Absent<HeaderRoles>);

/**
 * The roles a page paints with, from up to three seeds and the colour of the
 * page they render on. Throws when a seed or the page is not a `#rrggbb`
 * colour: the branding reader keeps anything else out before it reaches here.
 */
export function deriveBrandRoles(seeds: BrandSeeds | null | undefined, page: string): BrandRoles {
  const canvas = parseHex(page, "The page colour");
  const extreme = textOn(canvas) === "#000000" ? BLACK : WHITE;
  const action = seeds?.action == null ? null : parseHex(seeds.action, "The action seed");
  // An unset accent follows the button colour, and is unset too when that is.
  const accent = seeds?.accent == null ? action : parseHex(seeds.accent, "The accent seed");
  const header = seeds?.header == null ? null : parseHex(seeds.header, "The header seed");

  const actionRoles: ActionRoles | Absent<ActionRoles> =
    action === null ? {} : { action: colorHex(action), onAction: textOn(action) };
  const accentRoles: AccentRoles | Absent<AccentRoles> =
    accent === null ? {} : accentRolesOf(accent, canvas, extreme);
  const headerRoles: HeaderRoles | Absent<HeaderRoles> =
    header === null ? {} : { header: colorHex(header), onHeader: textOn(header) };
  return { ...actionRoles, ...accentRoles, ...headerRoles };
}

/**
 * The seeds a dark theme uses: each dark colour where one is set, and the
 * light one where it is not. Colour by colour, before the accent follows the
 * button colour in `deriveBrandRoles`, so a light accent the person set
 * outranks a dark button colour the accent would otherwise follow. A colour
 * set in neither stays unset. Either set may be absent.
 */
export function resolveDarkSeeds(
  colors: BrandSeeds | null | undefined,
  darkColors: BrandSeeds | null | undefined,
): Required<BrandSeeds> {
  return {
    action: darkColors?.action ?? colors?.action ?? null,
    accent: darkColors?.accent ?? colors?.accent ?? null,
    header: darkColors?.header ?? colors?.header ?? null,
  };
}

/** WCAG 2 contrast ratio between two colours, taken as opaque. */
export function contrastRatio(a: SrgbColor, b: SrgbColor): number {
  const la = luminance(a);
  const lb = luminance(b);
  const [light, dark] = la > lb ? [la, lb] : [lb, la];
  return (light + 0.05) / (dark + 0.05);
}

const BLACK: SrgbColor = { colorSpace: "srgb", components: [0, 0, 0], alpha: 1 };
const WHITE: SrgbColor = { colorSpace: "srgb", components: [1, 1, 1], alpha: 1 };

/**
 * The accent as a fill, its pale fill on the page, and its ink on both. The
 * ink moves toward `extreme`, whichever of black and white reads better on the
 * page, which reaches 4.58:1 there and, by `paleFill`'s construction, 4.5:1 on
 * the fill, so a shade that reads on both always exists.
 */
function accentRolesOf(accent: SrgbColor, canvas: SrgbColor, extreme: SrgbColor): AccentRoles {
  const accentFill = paleFill(accent, canvas, extreme);
  return {
    accent: colorHex(accent),
    accentFill: colorHex(accentFill),
    accentInk: colorHex(inkFor(accent, [canvas, accentFill], extreme)),
  };
}

/** Ties go to black: on a colour where both measure the same, either clears 4.58:1. */
function textOn(fill: SrgbColor): TextOnFill {
  return contrastRatio(BLACK, fill) >= contrastRatio(WHITE, fill) ? "#000000" : "#ffffff";
}

/** A `#rrggbb` colour, or a throw naming `what` it was meant to be. */
function parseHex(value: string, what: string): SrgbColor {
  if (typeof value !== "string" || !/^#[0-9a-f]{6}$/i.test(value)) {
    throw new Error(`${what} must be a #rrggbb colour, not ${JSON.stringify(value)}.`);
  }
  const channel = (at: number) => parseInt(value.slice(at, at + 2), 16) / 255;
  return { colorSpace: "srgb", components: [channel(1), channel(3), channel(5)], alpha: 1 };
}

/** `#rrggbb` for a colour, each channel the byte a stylesheet writes. */
function colorHex(color: SrgbColor): string {
  return `#${color.components
    .map((channel) =>
      Math.round(channel * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** An sRGB channel, from 0 to 1, as linear light, the start of WCAG's luminance. */
function linearChannel(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function luminance(color: SrgbColor): number {
  const [r, g, b] = color.components.map(linearChannel) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * A colour as a hex can carry it, each channel rounded to its byte. Every
 * contrast below is measured on this, the colour a page renders, never on the
 * unrounded value a search produced, so a colour that clears the bar by a
 * rounding error is never returned.
 */
function snapped(components: readonly number[]): SrgbColor {
  const [r, g, b] = components.map(
    (channel) => Math.round(Math.min(1, Math.max(0, channel)) * 255) / 255,
  ) as [number, number, number];
  return { colorSpace: "srgb", components: [r, g, b], alpha: 1 };
}

/**
 * The accent laid over the page at `ACCENT_FILL_STRENGTH`. On a page near the
 * middle of the lightness scale, a fill that strong can leave even black or
 * white below 4.5:1, and then no ink would read on it; the fill moves back
 * toward the page until the extreme reads again. On a page a person would
 * actually use, light or dark, that never happens.
 */
function paleFill(accent: SrgbColor, page: SrgbColor, extreme: SrgbColor): SrgbColor {
  const at = (strength: number) =>
    snapped(
      page.components.map(
        (channel, index) => channel + (accent.components[index]! - channel) * strength,
      ),
    );
  const nominal = at(ACCENT_FILL_STRENGTH);
  if (contrastRatio(extreme, nominal) >= MIN_CONTRAST) return nominal;
  // At strength 0 the fill is the page, on which the extreme reads.
  let enough = 0;
  let short = ACCENT_FILL_STRENGTH;
  for (let step = 0; step < SEARCH_STEPS; step++) {
    const middle = (enough + short) / 2;
    if (contrastRatio(extreme, at(middle)) >= MIN_CONTRAST) enough = middle;
    else short = middle;
  }
  return at(enough);
}

/**
 * The accent as text on every background given: the accent itself if it
 * reads, otherwise the accent with its lightness moved toward the extreme just
 * until it does. Hue and saturation are kept, so a pale yellow becomes a gold
 * rather than a grey. The extreme reads on every background, so each step that
 * way only brings the ink closer to reading, and the search halves the
 * lightness between a value known to fall short and one known to read. It only
 * ever returns the one known to read, measured as a hex, so the result reads
 * whatever the rounding does.
 */
function inkFor(
  accent: SrgbColor,
  backgrounds: readonly SrgbColor[],
  extreme: SrgbColor,
): SrgbColor {
  const reads = (color: SrgbColor) =>
    backgrounds.every((background) => contrastRatio(color, background) >= MIN_CONTRAST);
  if (reads(accent)) return accent;
  const [hue, saturation, lightness] = toHsl(accent.components);
  const at = (value: number) => snapped(fromHsl(hue, saturation, value));
  let short = lightness;
  let enough = extreme === BLACK ? 0 : 1;
  for (let step = 0; step < SEARCH_STEPS; step++) {
    const middle = (short + enough) / 2;
    if (reads(at(middle))) enough = middle;
    else short = middle;
  }
  return at(enough);
}

/** sRGB components to hue (degrees), saturation and lightness, each of the last two in 0..1. */
function toHsl(components: readonly number[]): [number, number, number] {
  const [r, g, b] = components as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const chroma = max - min;
  if (chroma === 0) return [0, 0, lightness];
  const saturation = chroma / (1 - Math.abs(2 * lightness - 1));
  const sector =
    max === r
      ? ((g - b) / chroma + 6) % 6
      : max === g
        ? (b - r) / chroma + 2
        : (r - g) / chroma + 4;
  return [sector * 60, Math.min(1, saturation), lightness];
}

/**
 * Hue, saturation and lightness back to sRGB components. Lightness 0 is black
 * and lightness 1 is white whatever the hue, which is what lets the ink's
 * search end on an extreme.
 */
function fromHsl(hue: number, saturation: number, lightness: number): [number, number, number] {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const sector = hue / 60;
  const second = chroma * (1 - Math.abs((sector % 2) - 1));
  const [r, g, b]: [number, number, number] =
    sector < 1
      ? [chroma, second, 0]
      : sector < 2
        ? [second, chroma, 0]
        : sector < 3
          ? [0, chroma, second]
          : sector < 4
            ? [0, second, chroma]
            : sector < 5
              ? [second, 0, chroma]
              : [chroma, 0, second];
  const offset = lightness - chroma / 2;
  return [r + offset, g + offset, b + offset];
}
