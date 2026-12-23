/**
 * The `make create` contract: the variables the scaffold skill and the family's
 * initializers may pass to a template's `make create`. It is the one list.
 * `create-contract.test.mjs` holds every template's Makefile to it, and
 * `initializers.test.mjs` holds every initializer's table of templates to it,
 * so an initializer's flags are checked against this list rather than kept by
 * hand beside it.
 */

/** What may be passed to any template's `make create`. */
export const SHARED = [
  "METHOD",
  "NAME",
  "TITLE",
  "DESCRIPTION",
  "PIPE",
  "AUTHOR_NAME",
  "AUTHOR_EMAIL",
  "REPO_URL",
  "LICENSE",
  "LICENSE_HOLDER",
  "LICENSE_YEAR",
  "DRY_RUN",
];

/** The variables that are switches: given as `1`, forwarded as a flag alone. */
export const SWITCHES = new Set(["DRY_RUN", "SKIP_CHECKS"]);

/**
 * What a template's gesture takes beyond the shared set. The scaffold passes
 * one only to that template, in answer to a refusal that names it.
 */
export const EXTRAS = {
  "webapp-js": ["SNAPSHOT", "METHOD_NAME", "LABEL", "SKIP_CHECKS"],
};

/** The required variable, forwarded in every run but one that gives `SNAPSHOT`. */
export const REQUIRED = "METHOD";

/**
 * The variable that takes the required one's place, in a template that declares
 * it among its extras: a method snapshot's link or file (`docs/method-snapshot.md`).
 * A run that gives it names no method and needs no key, and one that gives both
 * is refused.
 */
export const SNAPSHOT = "SNAPSHOT";
