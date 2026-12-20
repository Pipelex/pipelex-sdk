// @vitest-environment node
import { describe, expect, it } from "vitest";

import { callsLoadingFunction, MAX_STYLESHEET_BYTES, stylesheetFault } from "./design-css.mts";

describe("stylesheetFault", () => {
  it.each([
    ["an empty sheet", ""],
    ["rules and nested rules", "a{b:c}@layer x{@media (min-width:1px){.a{b:c}}}"],
    ["a layer's order", "@layer theme, base;.a{b:c}"],
    ["a container query", "@container app-shell (min-width:56rem){.a{b:c}}"],
    ["escaped punctuation", ".sm\\:p-\\[2px\\]{b:c}.w-1\\/2{b:c}.\\#a\\!b\\+c{b:c}"],
    ["a class starting with a digit", ".\\32 xl{b:c}.\\34 xl\\:p{b:c}"],
    ["a string holding a brace", '.a{content:"}"}'],
    ["a name that only resembles a loading function", ".a{b:my-url-thing;c:var(--url)}"],
  ])("accepts %s", (_, css) => {
    expect(stylesheetFault(css)).toBeNull();
  });

  it.each([
    ["url()", ".a{background:url(https://example.com/a.png)}", "loads an address"],
    ["a quoted url()", '.a{background:URL("https://example.com/a")}', "calls url()"],
    ["image-set() behind a prefix", '.a{b:-webkit-image-set("a" 1x)}', "calls image-set()"],
    ["src()", '.a{b:src("a")}', "calls src()"],
    ["a loading function spelled with an escape", ".a{b:\\75rl(x)}", "escapes a character"],
    ["a hexadecimal escape longer than a digit's", ".\\3a b{b:c}", "escapes a character"],
    ["an escape of a letter", ".\\g{b:c}", "escapes a character"],
    ["a trailing backslash", ".a{b:c}\\", "escapes a character"],
    ["@import", '@import "https://example.com/a.css";', "uses @import"],
    ["@font-face", "@font-face{font-family:x}", "uses @font-face"],
    ["an at-rule nested in an allowed one", "@layer a{@import x;}", "uses @import"],
    ["@property", "@property --x{syntax:'*'}", "uses @property"],
    ["a style's end", ".a{b:c}</style><script>", "holds markup"],
    ["an HTML comment", "<!-- .a{b:c} -->", "holds markup"],
    ["a comment", "/* a */.a{b:c}", "holds a comment"],
    ["a comment never closed", ".a{b:c}/* a", "holds a comment"],
    ["a string never closed", '.a{b:"c\n}', "a string that is never closed"],
    ["a block never closed", ".a{b:c", "leaves a rule unfinished"],
    ["a last rule without its block", ".a{b:c} .b", "leaves a rule unfinished"],
    ["a layer statement without its end", "@layer foo", "leaves a rule unfinished"],
    ["a block closed twice", ".a{b:c}}", "closes something it did not open"],
    ["brackets crossed", ".a{b:(c]}", "closes something it did not open"],
    ["a block with no rule", "{b:c}", "belongs to no rule"],
    ["a declaration outside a rule", "a:b;", "ends a rule before its block"],
    ["a control character", ".a{b:c\u0000}", "control character"],
    ["half of a surrogate pair", ".a{b:\ud800}", "not well-formed"],
    ["too much of it", ".a{b:c}".repeat(MAX_STYLESHEET_BYTES / 7 + 1), "larger than 64 KB"],
  ])("refuses %s", (_, css, fault) => {
    expect(stylesheetFault(css)).toContain(fault);
  });
});

describe("callsLoadingFunction", () => {
  it("finds one inside an arbitrary class, and takes the functions that load nothing", () => {
    expect(callsLoadingFunction("bg-[url(https://example.com/a)]")).toBe(true);
    expect(callsLoadingFunction("bg-[-webkit-image-set(a)]")).toBe(true);
    expect(callsLoadingFunction("w-[calc(100%-var(--x))]")).toBe(false);
  });
});
