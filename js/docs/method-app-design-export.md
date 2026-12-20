# The design export of a method app

A method app published from the Pipelex Studio has a design: a style, a page shell, a name, logos, fonts and, for some, designed form and result pages. Publishing the method app stores that design as a **design export**, a document that is data and never code, so that a project outside the Studio can wear the same look. `getMethodAppDesignExport` reads it. The types are in `src/method-app-design-export.ts`, exported from the package's root. It is the twin of `pipelex-sdk`'s `get_method_app_design_export`.

| Method | Route | Who may call it | Answer |
|---|---|---|---|
| `getMethodAppDesignExport(methodId)` | `GET /v1/methods/{method_id}/app/design-export` | A Builder of the method's workspace, by web session or API key | A `MethodAppDesignExport`. |

The call takes the method's bare catalog id, since a project made from a method knows that id and nothing of its method app. The export is the design as it was last published: a design changed since, or a branding kit changed since, shows only after the next publish. The kit the method app wears now is a separate read ([organization-branding.md](./organization-branding.md#several-kits)).

```ts
import { PipelexApiClient, isDesignExport } from "@pipelex/sdk";

const client = new PipelexApiClient();

const answer = await client.getMethodAppDesignExport("mt_abc123");
switch (answer.status) {
  case "available":
    if (!isDesignExport(answer.design_export)) {
      throw new Error("This design needs a newer release of this program.");
    }
    console.log(answer.design_export.brand_name, answer.design_export.shell.id);
    break;
  case "not_exported":
    console.log("Publish the method app again from the Studio to export its design.");
    break;
  case "no_app":
    console.log("This method has no method app.");
    break;
}
```

## The answer

`MethodAppDesignExport` is a union discriminated on `status`, so a test of `status` narrows every other member. A method without a method app, or one whose design was not exported, is an answer and not an error.

| `status` | Meaning | What is set |
|---|---|---|
| `available` | The method app was last published with its design. | `app_id`, `method_version` (the version of the method it was published with), `published_at` (ISO 8601, UTC) and `design_export`. |
| `not_exported` | The method app was last published without its design, or was created and never published since. Publishing it again from the Studio exports the design. | `app_id`; the rest is `null`. |
| `no_app` | The method has no method app. | Nothing; the rest is `null`. |

Every answer also carries `method_id`. A member the SDK does not know is kept. A `status` the SDK does not know, or an answer that lacks what its status brings, is an answer the SDK cannot read, thrown as an `ApiResponseError` coded `client.response_unreadable`.

## The document

**The platform serves the document as it was stored, whatever its version.** A document of schema version 1 is a `DesignExport`, and one of any other version an `UnknownDesignExport`, which types its `schema_version` alone. **Check which of the two you hold with `isDesignExport` before reading the design**: it narrows the type, which a test of `schema_version` itself does not. The guard proves the version and not the shape, since the client checks only that the document is an object with an integer `schema_version` and hands it back unchanged.

Members of schema version 1:

| Member | Meaning |
|---|---|
| `schema_version` | `1`. |
| `brand_name` | What the header band shows without a logo, and a logo's alternative text. |
| `shell` | The one page shell the method app wears: its `id`, and its trees. `compose` is the page while the person fills in the form, `run` the page from the moment a run starts, and `composer` the card around the form, `null` when the shell draws none. |
| `stylesheet` | The design compiled to CSS for both themes, with the classes of its shell. |
| `fonts` | The Google Fonts stylesheets the page links to. |
| `logos` | `light`, `dark` (`null` when the light one serves both themes) and `tile_in_dark`, whether the logo stands on a white tile in the dark theme; `null` when the header band shows the name. |
| `layouts` | The designed pages, `composer` for the form and `result` for the result, each `null` for the plain page; `null` when there are none. |

**A shell's tree** is made of nodes of three kinds. An element has a `tag` (`div`, `h1` or `p`), its `attrs`, each a text or `true`, its `class_name` and its `children`. A slot, `{ slot }`, is a place the page fills: `header`, `title`, `description`, `cover` or `content` in a page's tree, and `composer`, the form, in the card's. `null` is an empty place, kept so that its neighbours never change position when the page moves from `compose` to `run`.

**A layout** is the specification the public form renderer reads: `root`, the key of the element the page starts from, and `elements`, by key. The platform checks only its shape, so check it against the version of the method it is drawn for.

The platform checks a document when it is published, and the SDK repeats none of those checks. A program that writes a document into a project should hold the tags, attributes, class names, stylesheet and font links to its own closed list first.

## Reading a logo

Each logo is the export's own copy, described by its `uri`, `sha256`, `content_type`, `width` and `height`. The `uri` is a `pipelex-storage://` address, which `fetchArtifact` reads as it reads any stored file ([artifact-download.md](./artifact-download.md)), for the same people as the export:

```ts
import { createHash } from "node:crypto";
import { isDesignExport } from "@pipelex/sdk";

const design = answer.design_export; // of an available answer
if (isDesignExport(design) && design.logos !== null) {
  const { light } = design.logos;
  const response = await client.fetchArtifact(light.uri, { maxBytes: 1024 * 1024 });
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== light.sha256) {
    throw new Error("The logo's bytes are not the ones its export describes.");
  }
}
```

`resolveStorageUrl` turns the address into a short-lived link instead, for a page that only shows the picture. The next publish writes new copies under new addresses and erases these, so keep the bytes and not the address, and read the export again when a logo is no longer found.

## The refusals

| Status | `code` | When |
|---|---|---|
| none | `client.argument_invalid` | The method id is empty, `.` or `..`, or carries a version suffix; thrown as a `RequestArgumentError` before any request. |
| `403` | `auth.forbidden` | The caller is a Runner of the method's workspace. |
| `404` | `pipelex.catalog.not_found` | The organization holds no such method. A hosted platform that predates the route answers a `404` too. |
