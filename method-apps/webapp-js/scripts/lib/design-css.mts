/**
 * The check a published design's stylesheet passes before it is written into
 * the project (`docs/branding.md`, "What the command checks").
 *
 * The stylesheet comes from outside and ends up in the app's own build, so it
 * may set colours, sizes and fonts, and nothing else: it may not load anything,
 * import anything, or leave something open that would swallow what follows it.
 *
 * It is read with a tokenizer that follows the CSS Syntax specification
 * (`@csstools/css-tokenizer`, which has no dependency) rather than searched with
 * patterns, because a pattern sees the text and a browser sees the tokens: an
 * escaped `\75rl(` is a `url(` to the browser alone.
 */
import { tokenize, TokenType, type CSSToken, type ParseError } from "@csstools/css-tokenizer";

/** The most a stylesheet may weigh, in UTF-8 bytes. */
export const MAX_STYLESHEET_BYTES = 64 * 1024;

const AT_RULES: ReadonlySet<string> = new Set(["layer", "media", "container"]);

/** Functions that load something, or once ran code, whatever vendor prefix they carry. */
const LOADING_FUNCTIONS: ReadonlySet<string> = new Set([
  "url",
  "url-prefix",
  "src",
  "image",
  "image-set",
  "cross-fade",
  "element",
  "paint",
  "expression",
]);

/**
 * The one use a stylesheet has for a backslash: naming a class that holds
 * punctuation, or one that starts with a digit, which CSS spells `\3N`.
 */
const CLASS_ESCAPE = /^\\(?:[:/@.[\]()&,%*>=#!+]|3[0-9](?![0-9a-fA-F]))/;

const CLOSES: ReadonlyMap<TokenType, TokenType> = new Map([
  [TokenType.OpenCurly, TokenType.CloseCurly],
  [TokenType.OpenParen, TokenType.CloseParen],
  [TokenType.Function, TokenType.CloseParen],
  [TokenType.OpenSquare, TokenType.CloseSquare],
]);
const CLOSERS: ReadonlySet<TokenType> = new Set(CLOSES.values());

/** A function's name as the rules know it: lower case, with no vendor prefix. */
function plainName(name: string): string {
  return name.toLowerCase().replace(/^-(?:webkit|moz|ms|o)-/, "");
}

/** Whether `text` calls a function that loads something, for a class name, which is not CSS. */
export function callsLoadingFunction(text: string): boolean {
  for (const [, name] of text.matchAll(/([a-z-]+)\(/gi)) {
    const called = plainName(name!);
    for (const loading of LOADING_FUNCTIONS) if (called.endsWith(loading)) return true;
  }
  return false;
}

/** Why a token may not stand in a stylesheet, or `null` when it may. */
function tokenFault(token: CSSToken): string | null {
  switch (token[0]) {
    case TokenType.Comment:
      return "holds a comment";
    case TokenType.CDO:
    case TokenType.CDC:
      return "holds an HTML comment mark";
    case TokenType.URL:
    case TokenType.BadURL:
      return "loads an address with url()";
    case TokenType.BadString:
      return "holds a string that is never closed";
    case TokenType.AtKeyword: {
      const name = token[4].value.toLowerCase();
      return AT_RULES.has(name)
        ? null
        : `uses @${name}, and only @layer, @media and @container may`;
    }
    case TokenType.Function: {
      const name = plainName(token[4].value);
      return LOADING_FUNCTIONS.has(name) ? `calls ${name}(), which can load something` : null;
    }
    default:
      return null;
  }
}

/** Why the rules of a stylesheet are not whole, or `null` when each one is. */
function structureFault(tokens: readonly CSSToken[]): string | null {
  const open: TokenType[] = [];
  // The first token of the rule being read at the top level, until its block or its `;`.
  let rule: CSSToken | null = null;
  for (const token of tokens) {
    const type = token[0];
    if (type === TokenType.Whitespace || type === TokenType.EOF) continue;
    if (open.length === 0 && rule === null) {
      if (type === TokenType.OpenCurly) return "holds a block that belongs to no rule";
      rule = token;
    }
    const closer = CLOSES.get(type);
    if (closer !== undefined) {
      open.push(closer);
    } else if (CLOSERS.has(type)) {
      if (open.pop() !== type) return "closes something it did not open";
      if (open.length === 0 && type === TokenType.CloseCurly) rule = null;
    } else if (type === TokenType.Semicolon && open.length === 0) {
      // `@layer a, b;` is the one statement among the rules allowed here.
      const isLayer = rule![0] === TokenType.AtKeyword && rule![4].value.toLowerCase() === "layer";
      if (!isLayer) return "ends a rule before its block";
      rule = null;
    }
  }
  return open.length > 0 || rule !== null ? "leaves a rule unfinished" : null;
}

/** What is wrong with a design's stylesheet, as the end of a sentence, or `null` when nothing is. */
export function stylesheetFault(css: string): string | null {
  if (Buffer.byteLength(css, "utf-8") > MAX_STYLESHEET_BYTES) return "is larger than 64 KB";
  // Whatever page or tool the text is ever placed in, it cannot end that place.
  if (css.includes("</") || css.includes("<!--") || css.includes("-->")) return "holds markup";
  if (/[\u0000-\u0008\u000b-\u001f\u007f]/.test(css)) return "holds a control character";
  if (!css.isWellFormed()) return "is not well-formed text";
  for (let at = css.indexOf("\\"); at !== -1; at = css.indexOf("\\", at + 2)) {
    if (!CLASS_ESCAPE.test(css.slice(at, at + 5))) return "escapes a character it has no need to";
  }
  const errors: ParseError[] = [];
  const tokens = tokenize({ css }, { onParseError: (error) => errors.push(error) });
  for (const token of tokens) {
    const fault = tokenFault(token);
    if (fault !== null) return fault;
  }
  if (errors.length > 0) return `cannot be read as CSS (${errors[0]!.message})`;
  return structureFault(tokens);
}
