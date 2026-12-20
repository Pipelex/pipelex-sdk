# An organization's branding

An organization may carry brands, its branding kits, and keeps one of them as its default, which its apps wear unless an app is given another kit through its design draft ([below](#several-kits)). A kit is a name, a square logo and a wide one, each with an optional dark-mode variant, two colour sets of three colours, the light set and an optional dark one, a preset, a page shell, a typeface and a design system. The Pipelex Studio shows it on the organization's menu and on the apps of its methods, and an app scaffolded from a method-app template reads it with its API key to wear the same brand. A personal workspace never has one. Beside the brand, the branding says whether the organization holds the white-label entitlement, which Pipelex staff grant. A kit also holds the team's document templates ([below](#a-kits-document-templates)). The client reaches the default kit on two routes of the hosted API and the kits and their templates on their own, and the models are in `pipelex_sdk.product_models`. It is the twin of `@pipelex/sdk`'s `getBranding` and `updateOrganizationBranding`.

## The methods

| Method | Route | Who may call it | Answer |
|---|---|---|---|
| `get_branding()` | `GET /v1/branding` | Every member of the active organization, `runner` included, by web session or API key | The active organization's `OrganizationBranding`. |
| `update_organization_branding(org_id, update)` | `PATCH /v1/organizations/{org_id}/branding` | A caller with the `admin` or the `member` role in the active organization, never a `runner`, by web session | The `OrganizationBranding` as the write left it. |

Both answer the default kit, as the same model, so a client holds one type whichever it called, and a client that knows one kit only keeps working. `get_branding` takes no organization id: it reads the caller's active organization. An organization with no kit answers no branding at all, and `update_organization_branding` then gives it its first kit, the default, named after the organization. The routes of the kits themselves are [below](#several-kits).

## The branding

| Field | Type | Meaning |
|---|---|---|
| `org_id` | `str` | The organization the branding belongs to. |
| `kit_id` | `str \| None` | The default kit's id, `kit_<uuid4>`, or `None` when the organization has no kit. |
| `kit_name` | `str \| None` | The default kit's name, or `None` when the organization has no kit. |
| `revision` | `str \| None` | The kit's revision, fresh on every write of it, which a write sends back as `expected_revision` to land only over the kit it read ([below](#writing-over-the-kit-that-was-read)); `None` when the organization has no kit. |
| `org_name` | `str` | Its display name, the wordmark a client shows when it has no logo; an API key has no other route to read it. |
| `colors` | `BrandingColors` | The light colour set. |
| `dark_colors` | `BrandingColors` | The dark colour set, used in dark mode only. |
| `square_logo` | `LogoDescriptor \| None` | The square logo, for the organization menu and small headers. |
| `wide_logo` | `LogoDescriptor \| None` | The wide logo, for an app's header. |
| `dark_square_logo` | `LogoDescriptor \| None` | The square logo for dark mode; `None` falls back to `square_logo`. |
| `dark_wide_logo` | `LogoDescriptor \| None` | The wide logo for dark mode; `None` falls back to `wide_logo`. |
| `preset` | `str \| None` | The id of the preset the team started its design system from, `None` when not set. |
| `shell` | `str \| None` | The id of the page shell the team's method apps wear, `None` when not set. |
| `typeface` | `str \| None` | The id of the typeface the team sets its apps' text in, `None` when not set. |
| `design_system` | `BrandingDesignSystem \| None` | The team's design system, a DTCG token document, `None` when there is none. |
| `white_label` | `bool` | Whether the organization holds the white-label entitlement. |

A `BrandingColors` always carries its three fields, each `#rrggbb` in lower case or `None` when not set: `action` is the button colour, `accent` the accent colour and `header` the header band's colour. A dark colour that is `None` falls back to the light colour of the same role, and a light one that is `None` to Pipelex's own palette for that theme.

**The preset, the shell and the typeface.** `preset` is the id of the preset the team started its design system from, such as `corporate`; `shell` is the id of the page shell its method apps wear, such as `masthead`; `typeface` is the id of the typeface their text is set in, such as `manrope`. Both themes share them. The platform holds each to a shape, one to 32 lower-case letters, digits and hyphens (`^[a-z0-9-]{1,32}$`), and never to a list: the lists of presets, shells and typefaces live with the application that offers them, so a client reads an id it does not know as unset, and a preset or a shell added to that list needs no new SDK. None counts towards whether an app is branded, which stays a logo or a colour in either theme, since a branded app trades Pipelex's strip for the team's band and a preset alone would leave that band carrying nothing of the team's. The preset replaced the app style the branding carried before: the platform no longer answers `style`, and refuses a write naming it.

**The dark logos.** `dark_square_logo` and `dark_wide_logo` are the variants of the square and the wide logo a client draws in dark mode. A dark logo that is `None` falls back to the light logo of its slot, so a client draws the dark one in dark mode when there is one and the light one otherwise.

**The design system.** `design_system` is the team's DTCG token document (the Design Tokens Community Group format), typed `BrandingDesignSystem` (`dict[str, Any]`): the palette in both themes, typography, shape, depth, spacing, motion and the component treatments, or `None` when there is none. The application that writes it owns its format; the platform stores it as it was written, never reads a token, and checks only a shape it can check cheaply: a JSON object of at most 64 KiB of compact JSON, nested at most 32 objects deep, in which every member whose name does not start with `$` is a token or a group, so an object; an object holding `$value` is a token and holds no token or group of its own; a name holds no `{`, `}` or `.`, which DTCG reserves for references; and `$type` and `$description` are strings and `$extensions` an object wherever they appear. What a `$value` holds, which `$type` values exist and whether a reference resolves are the application's to check.

**The white-label entitlement.** `white_label` is `True` when the organization holds the white-label option: its method apps show no Pipelex mark anywhere a runner looks, whether or not the team set a brand. It is `False` for every other organization, a personal workspace included. It is not part of the brand the team sets: Pipelex staff grant and withdraw it, no branding write changes it, and `OrganizationBrandingUpdate` has no such field.

**A branding written before these fields existed** answers the dark logos, `preset`, `shell`, `typeface` and `design_system` `None` and `white_label` `False`. The client reads an answer that leaves any of them out, as a platform that predates them sends, the same way, as `@pipelex/sdk` reads it, and the branding still validates. It reads a `revision` left out as `None` too. It also reads `preset`, `shell`, `typeface` and `revision` as `None` when the answer sends a value that is not a string, `design_system` as `None` when it is not a JSON object, and `white_label` as `False` unless it is `True`.

A `LogoDescriptor` is what the platform recorded when it accepted the logo:

| Field | Meaning |
|---|---|
| `uri` | The `pipelex-storage://` address of the platform's own copy of the logo, never the upload URI the write sent: the platform copies every logo it accepts, under a new address each time, so the same bytes attached again get a new URI. The address is opaque: pass it on as it is, and read nothing from its path. Sending it back unchanged in its slot keeps the logo ([below](#writing-it)). `resolve_storage_url` turns it into a short-lived link to its bytes. |
| `sha256` | The SHA-256 of the logo's bytes, 64 lower-case hexadecimal digits, which serves as a cache key for them. |
| `content_type` | The type the platform read from the file's own bytes: `image/png`, `image/jpeg`, `image/webp` or `image/svg+xml`. |
| `width`, `height` | `float`s: the size in pixels for a raster, oriented as a browser draws it; for an SVG, its `width` and `height` in pixels when both are in absolute units, which is the size a browser draws it at, else the width and height of its `viewBox`; an SVG's may be fractional. Their ratio sizes the logo's box before the image loads. |

The response models are extension-open (`extra="allow"`), as every product model is, so a field a later platform adds is kept rather than refused.

## Writing it

Only the fields an `OrganizationBrandingUpdate` sets are sent: a value sets it, an explicit `None` clears it, and a field left unset keeps its value, so `OrganizationBrandingUpdate()` writes nothing and answers the branding as it stands. The model is closed (`extra="forbid"`), and so is `BrandingColorsUpdate`, so a misspelt field is refused when the update is built.

```python
from pipelex_sdk.product_models import BrandingColorsUpdate, OrganizationBrandingUpdate

# Set the button and accent colours, keep the header colour, clear the whole dark set,
# attach a square logo and its dark variant, remove the wide one, choose a preset and a shell,
# clear the typeface and replace the design system. Each logo is uploaded first, and the write
# takes the `uri` its upload answered.
square_logo = await client.upload_file("./logo.png")
dark_square_logo = await client.upload_file("./logo-dark.png")
branding = await client.update_organization_branding(
    org_id,
    OrganizationBrandingUpdate(
        colors=BrandingColorsUpdate(action="#14213d", accent="#fca311"),
        dark_colors=None,
        square_logo=square_logo.uri,
        dark_square_logo=dark_square_logo.uri,
        wide_logo=None,
        preset="corporate",
        shell="masthead",
        typeface=None,
        design_system=design_system,  # a DTCG token document, a dict
    ),
)
```

- **Colours** (`BrandingColorsUpdate`): each of `action`, `accent` and `header` takes `#rrggbb` in either case, stored in lower case. `colors=None` or `dark_colors=None` clears all three colours of that set. The client does not check a colour itself: the platform does, and names the field it refused.
- **Logos**: `square_logo`, `wide_logo`, `dark_square_logo` and `dark_wide_logo` take one of three values, a dark logo held to its slot's rules as the light one is. The `pipelex-storage://` URI of a file the organization uploaded on its own (`upload_file`, or `request_upload_grant` followed by `upload_with_grant`) sets a new logo: the platform reads and measures it, then writes its own copy under `branding/`, and the answer's `uri` names that copy, never the upload, which the platform leaves as it is. The `uri` the branding answers for that slot, sent back unchanged, leaves the slot out of the write: nothing is read, and the slot keeps whatever logo the branding names when the write lands, so a save that resends the logo it read never puts back one a concurrent save replaced. `None` removes the logo. The URI of a logo of one of the organization's kits, such as the other slot's logo or another kit's, sets a new logo the same way: the platform reads it and writes a copy of the kit's own, so deleting either kit never takes the other's logo. Any other URI, a run's or a method's file, is refused as `logo_not_an_upload`, and a `branding/` object no kit names any more as `logo_not_found`, since it may be erased already. Once the write has landed, the platform erases the `branding/` copy it replaced or cleared.
- **Preset, shell and typeface**: `preset`, `shell` and `typeface` each take an id of one to 32 lower-case letters, digits and hyphens, stored as it is whether or not such a preset, shell or typeface exists, or `None` to clear it. Writing one leaves the colours, the logos and the others as they are. The client does not check an id itself: the platform does, and names the field it refused. There is no `white_label` field, nor a `style` one, so an update naming either is refused when it is built, as the platform refuses a body naming it.
- **Design system**: `design_system` takes a DTCG token document, a `dict`, which replaces the stored one whole, or `None` to remove it. The client does not check its shape: the platform refuses one of another shape than the one [above](#the-branding) naming `design_system`, and writes nothing at all. The platform writes the branding and the design system in one write, so a refusal of either writes nothing, and a `503` leaves it unknown whether the whole write landed: the same `update` sent again is safe.
- **The rules a logo meets**: at most 1 MiB; a PNG, JPEG, WebP or SVG image by its bytes, whatever type the upload declared, an SVG in UTF-8 or, behind its byte-order mark, UTF-16; a still image, so never an animated PNG (an APNG) or an animated WebP; a raster of at most 4096 × 4096 pixels that decodes whole; a square logo's longer side at most 10% longer than its shorter, and a raster one at least 128 px on each side; a wide logo at least one and a half times as wide as it is tall, and a raster one at least 64 px tall. An SVG is measured from its root element, by its `width` and `height` when both are in absolute units, else by its `viewBox`, and each side must lie between 0.001 and 1,000,000, in pixels for a `width` or `height` and in the SVG's own units for a `viewBox`. It must declare no XML entities or external references and carry no active content: no `script` or `foreignObject` element, no element in the XHTML namespace, no `on…` event handler attribute, no `set` or `animate` that rewrites a link, no `xml-stylesheet` processing instruction, and no link but a reference inside the file (`#…`) or an embedded PNG, JPEG, GIF or WebP image (`data:image/…`), whether an `href`, an `xlink:href`, or a CSS `url()` or `src()`. Wherever a browser reads CSS, which is a `<style>` element's text and any attribute in no namespace or the SVG one, such as `style`, `fill` or `filter`, it must hold no `@import`, no `image()` or `image-set()`, and no escape (a backslash, which can spell a link out of sight). A `<style>` element itself is allowed, so the class-based styles a design tool exports pass, and so does a reference inside the file such as `fill:url(#grad)`; an attribute in another namespace, such as Inkscape's `inkscape:export-filename`, and a `data-*` one, such as the layer names Illustrator writes in `data-name`, are never read as CSS.

The write sends no `Idempotency-Key`, as `rename_organization` sends none. A later write that should keep a logo leaves its field unset, or sends back the `uri` the branding answered.

## Writing over the kit that was read

Two members saving the branding at once would otherwise each land over whatever the other wrote, so a client that derives one value from the others, such as a design system compiled from the colours, logos and typeface it read, could store one that no longer matches the kit. A write that should land only over the kit its caller read sends that kit's `revision` back as `expected_revision`, on `update_organization_branding` (`OrganizationBrandingUpdate`) and `update_branding_kit` (`BrandingKitUpdate`) alike:

```python
read = await client.get_branding()
branding = await client.update_organization_branding(
    org_id,
    OrganizationBrandingUpdate(
        colors=BrandingColorsUpdate(action="#14213d"),
        design_system=compile_design_system(read, action="#14213d"),
        expected_revision=read.revision,  # None when the organization had no kit
    ),
)
```

- **Set**, the write lands only while the kit still holds that revision. A kit written since is refused `409` `pipelex.org.not_manageable` whose `params.reason` is `branding_kit_changed` (`BrandingKitRefusalReason.KIT_CHANGED`) and whose `location.field` is `expected_revision`, and nothing is written: read the kit again and send the change anew. The answer's `revision` is the new one, which the next write sends.
- **An explicit `None`, on `update_organization_branding` only**, says the caller read no kit, which is what `get_branding` answers an organization with no kit: the write lands only on the first kit it creates, or on a default kit still as a first kit is created, empty and never written since, and is the `409` once the organization's kit has been written. A revision sent to an organization with no kit is the `409` too, and creates no kit. On `update_branding_kit` the kit is named, so `BrandingKitUpdate(expected_revision=None)` is refused when it is built, as the platform refuses it `422` `request.invalid`; `create_branding_kit` reads no kit, so `BrandingKitCreate` has no such field and refuses one when it is built.
- **Left unset**, the field is not sent, and the write lands over whatever the kit holds, as every write did before the field existed.

The field is part of the body, not a header, so an idempotency key's fingerprint covers it. A write retried after a `503` with the same `expected_revision` is refused as `branding_kit_changed` when the first attempt landed after all, since the kit then holds that attempt's revision: read the kit to see what it holds. A platform that predates the field refuses it as a key it does not know (`422` `request.invalid`), and answers no `revision`, which the client reads as `None`.

## When a write is refused

A refused write changes nothing, whichever part of it was refused, and raises an `ApiResponseError` whose `problem` is the platform's problem document; only a `503` leaves it unknown whether the write landed:

| Status | `problem.code` | When |
|---|---|---|
| `403` | `auth.forbidden` | The caller is a runner, or holds no recognised role in the organization. |
| `403` | `pipelex.org.mismatch` | `org_id` is not the caller's active organization, or a logo's URI is a file of another organization. |
| `404` | `pipelex.org.not_found` | The organization does not exist. |
| `409` | `pipelex.org.not_manageable` | The organization is a personal workspace, which has no branding, or, with `params.reason` `branding_kit_changed` and `location.field` `expected_revision`, the kit was written since the revision the write expected ([above](#writing-over-the-kit-that-was-read)). |
| `422` | `request.invalid` | A colour is not `#rrggbb`, a preset, a shell or a typeface is not an id of the shape `^[a-z0-9-]{1,32}$`, or the design system is not of the shape the platform holds it to. |
| `422` | `request.unsupported` | A logo was refused ([below](#a-refused-logo)). |
| `422` | `pipelex.storage.uri_invalid` | A logo's URI is not a storage URI. |
| `503` | `runtime.unavailable` | The platform's storage failed while reading or copying a logo, or its database failed or could not be reached, so the write may have landed or not. Its `retry` is `yes`: the same `update` sent again is safe, and `get_branding` reads what the branding holds. |

**A refused field is named by its `location.field`**, so a settings screen shows each sentence under the control it concerns: a colour by its dotted key, such as `colors.action` or `dark_colors.header`, and a preset, a shell, a typeface or the design system by its own key. When the write refuses one such field alone, the problem itself names it, in `problem.location.field` and in `problem.params.field`, and carries no `errors`; when it refuses several, it names the first and carries one `ProblemItem` per refused field in `errors`, each with its own `location.field`.

### A refused logo

**A refused logo is a `422` `request.unsupported`**, one problem for every logo of the body. It names the logo that broke the first rule in its `location.field` and `params.field`, the slot's key (`square_logo`, `wide_logo`, `dark_square_logo` or `dark_wide_logo`), and that rule in `params.reason`, one `LogoRefusalCode` (`pipelex_sdk.errors`) names. When several rules are broken, in one logo or across several, the problem also carries `errors`, one `ProblemItem` per broken rule, each with its own `location.field`, `params.field` and `params.reason`; a lone broken rule carries no `errors`. Every `detail` is the code's general sentence and never the measure: the platform keeps the sentences below for its logs, so a client writes the sentence it shows under a slot from the reason.:

| `params.reason` | `LogoRefusalCode` | What the platform logs, for example |
|---|---|---|
| `logo_not_an_upload` | `NOT_AN_UPLOAD` | The square logo must be a newly uploaded file, a logo of one of the organization's kits, or the URI the square logo already has. |
| `logo_not_found` | `NOT_FOUND` | The square logo file was not found in the organization's uploads; upload it again. |
| `logo_too_large` | `TOO_LARGE` | The wide logo file is 2,048 KiB; a logo file can be at most 1 MiB (1,024 KiB). |
| `logo_type_not_accepted` | `TYPE_NOT_ACCEPTED` | The square logo file is a GIF image; a logo must be a PNG, JPEG, WebP or SVG image. (An animation reads "The square logo is an animated WebP; a logo must be a still image.", or "an animated PNG" for an APNG.) |
| `logo_unreadable` | `UNREADABLE` | The wide logo is an SVG that cannot be read: it is not well-formed XML. (An SVG side out of range reads "… its width or height lies outside the 0.001 to 1,000,000 px a logo's side may measure.", or "… its viewBox's width or height lies outside the 0.001 to 1,000,000 units a logo's side may measure." A raster reads "The square logo looks like a JPEG image but cannot be read: the file is damaged or incomplete.", its one frame being decoded whole so a file cut short is caught whatever its format, or "… at 5,000 × 5,000 px it has more than the 16,777,216 pixels (4096 × 4096) a logo may have.") |
| `logo_active_content` | `ACTIVE_CONTENT` | The square logo is an SVG that carries active content, which a logo may not: a \<script\> element. (Or: a \<foreignObject\> element; an element in the XHTML namespace; an event handler attribute (onload); a \<set\> element that rewrites a link; a link to something outside the file, where only a reference inside it or an embedded PNG, JPEG, GIF or WebP image is allowed; an xml-stylesheet processing instruction, which loads a style sheet; a CSS @import, which loads a style sheet; a CSS url() that links to something outside the file, where only a reference inside it or an embedded PNG, JPEG, GIF or WebP image is allowed, which reads "a CSS src()" for `src()`; a CSS image-set() function, which can load an image from outside the file, which reads "a CSS image() function" for `image()`; a CSS escape (a backslash), which can disguise a link.) |
| `logo_not_square` | `NOT_SQUARE` | The square logo is 640 × 512 px, 1.25 times as wide as it is tall; a square logo's longer side can be at most 10% longer than its shorter side. |
| `logo_too_small` | `TOO_SMALL` | The square logo is 100 × 100 px; a square logo must be at least 128 px on each side. |
| `logo_not_wide` | `NOT_WIDE` | The wide logo is 600 × 500 px, 1.2 times as wide as it is tall; a wide logo must be at least 1.5 times as wide as it is tall. |
| `logo_too_short` | `TOO_SHORT` | The wide logo is 240 × 48 px; a wide logo must be at least 64 px tall. |

The two refusals of a logo URI that come before any file is read, `422` `pipelex.storage.uri_invalid` and `403` `pipelex.org.mismatch` for another organization's file, name the slot in the problem's own `location.field`, with no `errors`. So one slot's refusals are read the same way in every case: the problem's `errors` when it carries some, else the problem itself, kept when its `location.field` is the slot.

```python
try:
    await client.update_organization_branding(org_id, OrganizationBrandingUpdate(square_logo=uri))
except ApiResponseError as exc:
    problem = exc.problem
    refusals = problem.errors or [problem]
    under_square = [
        (refusal.params.as_wire().get("reason") if refusal.params is not None else None) or refusal.code
        for refusal in refusals
        if refusal.location is not None and refusal.location.field == "square_logo"
    ]
    # Write a sentence for each reason under the square logo's slot; an error naming no field goes elsewhere.
```

`get_branding` raises `403` `pipelex.org.required` when the caller has no active organization and `404` when its organization's row is missing. Either method raises the `ApiResponseError` of an answer it cannot read for a `2xx` that is not the branding, an empty one included.

## Several kits

An organization keeps several kits, one of them the default, and every kit has its own name and its own logos, colours, preset, shell, typeface and design system; the white-label entitlement belongs to the organization, so every kit answers the same. Its apps wear the default unless an app is given another kit through its design draft, and the organization's first kit is always the default. A personal workspace never has a kit.

| Method | Route | Who may call it | Answer |
|---|---|---|---|
| `list_branding_kits(*, workspace_id=None, project_id=None)` | `GET /v1/branding/kits?workspace_id=&project_id=` | Every member, `runner` included, by web session or API key, for the organization's kits; a Builder or a workspace admin of the workspace for a workspace's or a project's | A `BrandingKitList`: `org_id`, `default_kit_id`, the default of what was named, and `kits`, every kit oldest first within its owner, the organization's, the workspace's, then the project's, as a `BrandingKitSummary`. |
| `get_branding_kit(kit_id, *, workspace_id=None, project_id=None)` | `GET /v1/branding/kits/{kit_id}?workspace_id=&project_id=` | Every member, by web session or API key, for the organization's kits; a Builder or a workspace admin of the workspace for a workspace's or a project's | The `BrandingKit`, with its design system. |
| `create_branding_kit(org_id, create, *, idempotency_key=None)` | `POST /v1/organizations/{org_id}/branding/kits` | The `admin` or the `member` role, never a `runner`, by web session | The new `BrandingKit`, answered `201`. |
| `update_branding_kit(org_id, kit_id, update)` | `PATCH /v1/organizations/{org_id}/branding/kits/{kit_id}` | As `create_branding_kit` | The `BrandingKit` as the write left it. |
| `set_default_branding_kit(org_id, kit_id)` | `POST /v1/organizations/{org_id}/branding/kits/{kit_id}/default` | As `create_branding_kit` | The `BrandingKit`, now the default. |
| `delete_branding_kit(org_id, kit_id, *, idempotency_key=None)` | `DELETE /v1/organizations/{org_id}/branding/kits/{kit_id}` | As `create_branding_kit` | A `BrandingKitDeletion`: `org_id`, `deleted_kit_id`, `default_kit_id` and `moved_method_ids`. |
| `get_method_branding_kit(method_id)` | `GET /v1/methods/{method_id}/branding/kit` | A Builder of the method's workspace, by web session or API key; a `runner` is refused `403` `auth.forbidden` and reads the brand an app shows through `/v1/apps` | A `MethodBrandingKit`. |

**Whose kits are read.** `list_branding_kits` and `get_branding_kit` read the organization's kits when they name no owner. `workspace_id` reads a workspace's own kits, sent as the `workspace_id` query parameter, and `project_id` every kit a project's app may wear, the organization's, its workspace's, then its own, sent as `project_id`; the list's `default_kit_id` is then that owner's default, `None` for an organization or a workspace with no kit, and for `project_id` the kit the project's app wears when it was given none, its workspace's default, else the organization's, never a kit the app was given itself, `None` only when its workspace and organization have none. A call names at most one owner: naming both is refused with a `RequestArgumentError` (`client.argument_invalid`, naming `project_id` with the reason `mutually_exclusive`) before any request. A `kit_id` outside what was named is refused `422` `request.invalid` naming `kit_id`, as a kit that does not exist is. A workspace the caller is not in, and a project of one, answer the `404` `pipelex.org.not_found` of one that does not exist, and a Runner of the workspace is refused `403` `auth.forbidden` naming `member`. `list_branding_templates` names its owner the same way ([below](#a-kits-document-templates)).

**A kit** (`BrandingKit`) carries the fields of `OrganizationBranding` above, its `kit_id` and `kit_name` never `None`, and its `revision` never `None` from a platform that sends one, plus `is_default`, `created_at` and `updated_at`, both ISO 8601 UTC, and the client reads it as it reads the default kit. **A kit in the list** (`BrandingKitSummary`) carries everything but its design system, which `get_branding_kit` answers, and none of the organization's fields, which the list carries once, its `revision` included; it names its kit `name`, where a `BrandingKit` says `kit_name`, as the platform sends it.

**Writing a kit.** `create_branding_kit`'s body (`BrandingKitCreate`) is the branding fields of `update_organization_branding`'s (`BrandingFieldsUpdate`) plus a required `name`, and `update_branding_kit`'s (`BrandingKitUpdate`) is the same with an optional one and an optional `expected_revision` ([above](#writing-over-the-kit-that-was-read)), so a rename is an update setting `name` alone, and `BrandingKitUpdate(name=None)` is refused when it is built; a name is never `None`, since a kit always has one. A name is one to 60 characters once its surrounding blanks are trimmed, none of them a control or invisible formatting character, and no two kits of one owner share one, compared without case or width, so a project's list may hold two kits of one name, told apart by `kit_id`. **A kit is duplicated** by creating one with another kit's values: each logo URI of the other kit is copied into an object of the new kit's own. `set_default_branding_kit` makes a kit the default, which `get_branding` then answers; setting the default again answers the same.

**Deleting a kit.** `delete_branding_kit` erases the kit, its logos and its document templates, and every method whose app wore it moves to the default, listed in `moved_method_ids`. A move a failure interrupted lists the methods moved before it, and a method still naming the deleted kit wears the default all the same. **The default is never deleted**: make another kit the default first.

**The kit a method's app wears.** `get_method_branding_kit` answers the kit the method's surfaces wear as `kit`: the kit its app was given through its design draft, else the kit the method's own branding still names (the top-level `kit_id`), else its workspace's default kit, else the organization's default; `None` when none exists. The step through the method's own branding goes away when the platform retires per-method branding. Read its id from `kit.kit_id`. The top-level `kit_id` is the kit a method's own branding still names, `None` when it names none or one deleted since; the platform retires it with per-method branding, so do not rely on it. A method the organization does not hold raises `404` `pipelex.catalog.not_found`. The client has no call that names a method's kit: an app is given its kit through its design draft. The design the method app was last published with, its logos included, is a separate read, `get_method_app_design_export` ([method-app-design-export.md](./method-app-design-export.md)).

**Idempotency.** A creation sent again is refused as a name taken, and a deletion sent again as a kit the organization does not have, so a write whose answer was lost reads as a failure. `create_branding_kit` and `delete_branding_kit` take an `idempotency_key`, sent as the `Idempotency-Key` header: under the same key the hosted API answers a retry with the first write's stored answer and runs nothing. The other kit writes give the same answer when sent again, and send no key.

### When a kit's write is refused

Each kit write is held to `update_organization_branding`'s guards and refusals, in its order, and adds its own:

| Status | `code` | When |
|---|---|---|
| `409` | `pipelex.org.not_manageable` | `params.reason` is `branding_kit_name_taken` for a name another kit of the organization carries, `branding_kit_limit` for one kit more than an organization may keep, `default_branding_kit` for a deletion of the default kit, `branding_kit_changed` for a write whose kit was written since the `expected_revision` it sent, or `personal_organization` for a personal workspace. `BrandingKitRefusalReason` in `pipelex_sdk.errors` names them all. |
| `422` | `request.invalid` | A kit the organization does not have, another organization's included, naming `kit_id` in `location.field`, on every route that names a kit; a name that is empty once trimmed, too long or holds a control character, naming `name`; or an `expected_revision` longer than 64 characters, naming `expected_revision`. |
| `403` | `auth.forbidden` | A runner writing any kit. |

## A kit's document templates

A kit holds the team's document templates beside its logos: Word documents, Excel workbooks, PowerPoint presentations and HTML templates, the formats a `PipeDocGen` step takes a template in, each under a role. The Studio's build assistant copies the template whose role fits into a method it builds, as a file of the method, and a hosted run binds the running organization's kit templates by role ([below](#templates-bound-at-run-time)). `get_branding` answers no template: a program reads a kit's templates with `list_branding_templates`, which an API key reaches too.

| Method | Route | Who may call it | Answer |
|---|---|---|---|
| `list_branding_templates(*, kit_id=None, workspace_id=None, project_id=None)` | `GET /v1/branding/templates?kit_id=&workspace_id=&project_id=` | Every member, `runner` included, by web session or API key, for the organization's kits; a Builder or a workspace admin of the workspace for a workspace's or a project's | A `DocumentTemplateList`: `org_id`, `kit_id`, the default kit's unless `kit_id` names another, `None` when there is no such default, for an organization or a workspace with no kit, or a project whose workspace and organization have none, and `templates`, oldest first. |
| `add_branding_template(org_id, create, *, idempotency_key=None)` | `POST /v1/organizations/{org_id}/branding/templates` | The `admin` or the `member` role, never a `runner`, by web session | The new `DocumentTemplate`, answered `201`. |
| `update_branding_template(org_id, template_id, update)` | `PATCH /v1/organizations/{org_id}/branding/templates/{template_id}` | As `add_branding_template` | The `DocumentTemplate` as the write left it. |
| `delete_branding_template(org_id, template_id, *, idempotency_key=None)` | `DELETE /v1/organizations/{org_id}/branding/templates/{template_id}` | As `add_branding_template` | A `DocumentTemplateDeletion`: `org_id`, `kit_id` and `deleted_template_id`. |

**Whose kits are read.** `list_branding_templates` reads among the organization's kits when it names no owner. `workspace_id` reads among a workspace's own kits, sent as the `workspace_id` query parameter, and `project_id` among every kit a project's app may wear, the organization's, its workspace's, then its own, sent as `project_id`; the default kit is then that owner's, and for `project_id` the one the project's app wears when it was given none, its workspace's default, else the organization's; a kit given to the app itself is listed by naming its `kit_id`. The call names at most one owner: naming both is refused with a `RequestArgumentError` (`client.argument_invalid`, naming `project_id` with the reason `mutually_exclusive`) before any request. A `kit_id` outside what was named is refused `422` `request.invalid` naming `kit_id`, as a kit that does not exist is. A workspace the caller is not in, and a project of one, answer the `404` `pipelex.org.not_found` of one that does not exist, and a Runner of the workspace is refused `403` `auth.forbidden` naming `member`.

**A template** (`DocumentTemplate`) carries its `template_id` (`doctpl_…`), the `kit_id` of its kit, its `role`, its `format` (`docx`, `xlsx`, `pptx` or `html`, a `DocumentTemplateFormat`, read from the file's bytes), the `filename` shown for it, its file's `uri`, `sha256`, `content_type` and `size` in bytes, and `created_at` and `updated_at`, both ISO 8601 UTC. The `uri` names an object the branding owns, which `resolve_storage_url` turns into a short-lived link to its bytes. `role` and `format` are read open: the `DocumentTemplateRole` or `DocumentTemplateFormat` member when this SDK knows it, and the raw string of a role the team named or a format a later platform adds.

**Adding one.** `add_branding_template`'s body (`DocumentTemplateCreate`) is JSON: `file`, the `pipelex-storage://` URI of a file the organization uploaded, a `role`, and optionally a `filename`, `<role>.<format>` when left out, and the `kit_id` it goes on, the default kit when left out. An organization with no kit gets its first, the default, as `update_organization_branding` gives it. The platform reads the file before it settles the kit, so a refused file creates no kit: a Word document, an Excel workbook, a PowerPoint presentation or an HTML template, judged by its bytes and never by its declared type or name, at most 10 MiB, an HTML template at most 2 MiB, with no macros. It copies an accepted file into an object of the branding's own, which the answer's `uri` names, and leaves the upload as it is. **A template is copied into another kit** by sending its `uri` as the `file` of an addition naming that kit.

**The role.** A role is one to 40 characters once trimmed, with no control or invisible formatting character. `letterhead`, `report` and `invoice` (`DocumentTemplateRole`) are stored in lower case whatever case they were typed in, and any other role as the team wrote it. **A role is unique within its kit for each format**, compared without case or width: a second Word letterhead is refused, while an HTML letterhead beside it is accepted. A kit holds a limited number of templates. The `filename` is display only: its directories are dropped, it is held to 120 characters, and one made of dots alone is refused.

**Replacing and deleting.** `update_branding_template`'s body (`DocumentTemplateUpdate`) takes a new `file`, `role` or `filename`, each left unset, or `None`, to keep it, so `DocumentTemplateUpdate()` writes nothing and answers the template as it stands. A new file of another format, sent without a `filename`, keeps the name it had under the new format's extension, and the previous file is erased once the template names the new one. `delete_branding_template` deletes the template, then its file. A kit's deletion deletes its templates with it.

**Idempotency.** An addition sent again is refused as a role taken, and a deletion sent again as a template the organization does not have, so a write whose answer was lost reads as a failure: `add_branding_template` and `delete_branding_template` take an `idempotency_key`, sent as the `Idempotency-Key` header, under which the hosted API answers a retry with the first write's stored answer and runs nothing. A replacement sent again writes the same template, and sends no key.

### Templates bound at run time

A hosted run binds the running organization's kit templates by role, so a `PipeDocGen` step naming a `template_role`, such as `template_role = "letterhead"`, prints on the kit template bound to that role. The kit is the one the method wears for the running organization: when the method is the organization's own, the kit its app wears ([above](#several-kits)), else that organization's default kit; a personal workspace or an organization with no kit binds none. Only the office formats are bound, `docx`, `xlsx` and `pptx`, never an `html` template. A kit holds one template per role and format, but two additions that race each other can leave two, and the run then binds the oldest, the first of them that `list_branding_templates` answers when given that kit's `kit_id`, which a kit other than the default needs, with its owner's `workspace_id` or `project_id` for a workspace's or a project's kit. Before the run starts, the runtime checks each bound template against the shapes of the declared inputs of the step that names its role and against how the step fills them (`table_fill` and its options), never against a run's values. A template that does not fit is skipped with a warning logged with the run, and the step prints on its own `template_file`, or on its auto-layout when it has none, as it does when nothing is bound to its role. The SDK needs no new call for this: the platform computes the bindings when it starts the run, and a client starts it as before.

### When a template's write is refused

Each template write is held to `update_organization_branding`'s guards, in its order (`403` `pipelex.org.mismatch`, `403` `auth.forbidden` for a runner, `404` `pipelex.org.not_found`), and adds its own:

| Status | `code` | When |
|---|---|---|
| `422` | `request.unsupported` | A file the platform read and refused, with `params.field` `file` and a `params.reason` `pipelex_sdk.errors.DocumentTemplateRefusalCode` names: `template_not_an_upload` for a URI that is neither an upload of the organization nor a template of one of its kits, `template_not_found` for an upload that is not there, `template_too_large`, `template_type_not_accepted` (an Office template such as `.dotx`, a slide show, an older binary Office format, an SVG or an XML document among them), `template_macro_enabled` and `template_unreadable` for a package that cannot be opened cheaply or safely. The problem's `detail` is the code's sentence. |
| `422` | `pipelex.storage.uri_invalid` | A `file` that is not a storage URI, naming `file` in `location.field`. |
| `403` | `pipelex.org.mismatch` | A `file` of another organization, naming `file` in `location.field`. |
| `409` | `pipelex.org.not_manageable` | `params.reason` is `branding_template_role_taken` for a role the kit already holds in the file's format, `branding_template_limit` for one template more than a kit may hold, or `personal_organization` for a personal workspace. `pipelex_sdk.errors.DocumentTemplateRefusalReason` names all three. |
| `422` | `request.invalid` | A template the organization does not have, naming `template_id`; a kit it does not have, naming `kit_id`, `list_branding_templates` included; a role or a filename the platform does not accept, naming `role` or `filename`. |
| `503` | `runtime.unavailable` | A failure of the platform's storage or its database; a replacement that met a concurrent write answers it too, and a retry passes. |
