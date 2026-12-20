# The design export of a method app

A method app published from the Pipelex Studio has a design: a style, a page shell, a name, logos, fonts and, for some, designed form and result pages. Publishing the method app stores that design as a **design export**, a document that is data and never code, so that a project outside the Studio can wear the same look. `get_method_app_design_export` reads it. The models are in `pipelex_sdk.product_models`. It is the twin of `@pipelex/sdk`'s `getMethodAppDesignExport`.

| Method | Route | Who may call it | Answer |
|---|---|---|---|
| `get_method_app_design_export(method_id)` | `GET /v1/methods/{method_id}/app/design-export` | A Builder of the method's workspace, by web session or API key | A `MethodAppDesignExport`. |

The call takes the method's bare catalog id, since a project made from a method knows that id and nothing of its method app. The export is the design as it was last published: a design changed since, or a branding kit changed since, shows only after the next publish. The kit the method app wears now is a separate read ([organization-branding.md](./organization-branding.md#several-kits)).

```python
from pipelex_sdk.client import PipelexAPIClient
from pipelex_sdk.product_models import (
    DesignExport,
    MethodAppDesignExportAvailable,
    MethodAppDesignExportNoApp,
    MethodAppDesignExportNotExported,
)

async with PipelexAPIClient() as client:
    answer = await client.get_method_app_design_export("mt_abc123")
    match answer:
        case MethodAppDesignExportAvailable(design_export=DesignExport() as design):
            print(design.brand_name, design.shell.id)
        case MethodAppDesignExportAvailable():
            print("This design needs a newer release of this program.")
        case MethodAppDesignExportNotExported():
            print("Publish the method app again from the Studio to export its design.")
        case MethodAppDesignExportNoApp():
            print("This method has no method app.")
```

## The answer

`MethodAppDesignExport` is a union of one class per status, discriminated on `status`, so a `match` over the classes narrows every other field. A method without a method app, or one whose design was not exported, is an answer and not an error.

| `status` | Meaning | What is set |
|---|---|---|
| `available` | The method app was last published with its design. | `app_id`, `method_version` (the version of the method it was published with), `published_at` (ISO 8601, UTC) and `design_export`. |
| `not_exported` | The method app was last published without its design, or was created and never published since. Publishing it again from the Studio exports the design. | `app_id`; the rest is `None`. |
| `no_app` | The method has no method app. | Nothing; the rest is `None`. |

Every answer also carries `method_id`. A field the SDK does not know is kept in `model_extra`. A `status` the SDK does not know, or an answer that lacks what its status brings, is an answer the SDK cannot read, raised as an `ApiResponseError` coded `client.response_unreadable`.

## The document

**The platform serves the document as it was stored, whatever its version.** A document of schema version 1 reads as a `DesignExport`, and one of any other version as an `UnknownDesignExport`, which types its `schema_version` alone and keeps every other member in `model_extra`. **Check which of the two you hold before reading the design.** A document of version 1 that lacks one of its fields is an answer the SDK cannot read.

Fields of schema version 1:

| Field | Meaning |
|---|---|
| `schema_version` | `1`. |
| `brand_name` | What the header band shows without a logo, and a logo's alternative text. |
| `shell` | The one page shell the method app wears: its `id`, and its trees. `compose` is the page while the person fills in the form, `run` the page from the moment a run starts, and `composer` the card around the form, `None` when the shell draws none. |
| `stylesheet` | The design compiled to CSS for both themes, with the classes of its shell. |
| `fonts` | The Google Fonts stylesheets the page links to. |
| `logos` | `light`, `dark` (`None` when the light one serves both themes) and `tile_in_dark`, whether the logo stands on a white tile in the dark theme; `None` when the header band shows the name. |
| `layouts` | The designed pages, `composer` for the form and `result` for the result, each `None` for the plain page; `None` when there are none. |

**A shell's tree** is made of nodes of three kinds. An element has a `tag` (`div`, `h1` or `p`), its `attrs`, each a text or `True`, its `class_name` and its `children`. A slot, `{ slot }`, is a place the page fills: `header`, `title`, `description`, `cover` or `content` in a page's tree, and `composer`, the form, in the card's. `None` is an empty place, kept so that its neighbours never change position when the page moves from `compose` to `run`.

**A layout** is the specification the public form renderer reads: `root`, the key of the element the page starts from, and `elements`, by key. The platform checks only its shape, so check it against the version of the method it is drawn for.

The platform checks a document when it is published, and the SDK repeats none of those checks. A program that writes a document into a project should hold the tags, attributes, class names, stylesheet and font links to its own closed list first.

## Reading a logo

Each logo is the export's own copy, described by its `uri`, `sha256`, `content_type`, `width` and `height`. The `uri` is a `pipelex-storage://` address, which `fetch_artifact` reads as it reads any stored file ([artifact-download.md](./artifact-download.md)), for the same people as the export:

```python
import hashlib

from pipelex_sdk.artifact_models import FetchArtifactOptions

logos = design.logos  # a `DesignExport`
if logos is not None:
    async with client.fetch_artifact(logos.light.uri, FetchArtifactOptions(max_bytes=1024 * 1024)) as stream:
        content = await stream.read()
    if hashlib.sha256(content).hexdigest() != logos.light.sha256:
        msg = "The logo's bytes are not the ones its export describes."
        raise ValueError(msg)
```

`resolve_storage_url` turns the address into a short-lived link instead, for a page that only shows the picture. The next publish writes new copies under new addresses and erases these, so keep the bytes and not the address, and read the export again when a logo is no longer found.

## The refusals

| Status | `code` | When |
|---|---|---|
| none | `client.argument_invalid` | The method id is empty, `.` or `..`, or carries a version suffix; raised as a `RequestArgumentError` before any request. |
| `403` | `auth.forbidden` | The caller is a Runner of the method's workspace. |
| `404` | `pipelex.catalog.not_found` | The organization holds no such method. A hosted platform that predates the route answers a `404` too. |
