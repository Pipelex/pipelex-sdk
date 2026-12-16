# An app's fixed inputs

An **app** is a saved method as a host shows it to the people who run it. Its builder may **fix** the value of an input once, on the app: typically an input the method marks with the role `reference` (the company playbook, the checklist, the template) or `setting` (the output language, the depth), which rarely changes from one run to the next. The host then shows the app's runners only the other inputs, and every run it starts sends the fixed values beside theirs. The builder sees what is fixed and can unfix it. Since roles are non-normative, any input may be fixed.

The method itself only says, through `role`, that an input rarely changes. Which inputs are fixed, and to what, is a property of the app, stored by the hosted platform, which never checks a value against the method's inputs and never merges one into a run: the host does both. The client reaches the read on the hosted API's `GET /v1/methods/{method_id}/fixed-inputs` and the writes on `PUT` and `DELETE /v1/methods/{method_id}/fixed-inputs/{input_name}`, and **every route answers the whole map**. The models are in `pipelex_sdk/method_fixed_input_models.py`: `FixedInputValue`, the value as a run takes it, `MethodFixedInput`, one fixed input as served, and `MethodFixedInputs`, the map. They are the twins of `@pipelex/sdk`'s `method-fixed-inputs.ts`. The platform's own account of the contract is pipelex-server's `platform/docs/method-fixed-inputs.md`.

```python
import uuid

from pipelex_sdk.client import PipelexAPIClient
from pipelex_sdk.method_fixed_input_models import FixedInputValue

async with PipelexAPIClient() as client:
    # A builder fixes the output language on the app: its runners no longer see that input.
    fixed_map = await client.fix_method_input(
        "mt_abc123", "language", FixedInputValue(concept="Text", content="fr"), idempotency_key=str(uuid.uuid4())
    )

    # A host opening the app reads the map, hides the inputs it fixes, and merges them into each run.
    fixed_map = await client.get_method_fixed_inputs("mt_abc123")

    # The builder unfixes it again.
    await client.unfix_method_input("mt_abc123", "language", idempotency_key=str(uuid.uuid4()))
```

## The map

| Field | Meaning |
|---|---|
| `method_id` | The bare id of the method whose app the values specialise. |
| `fixed` | The fixed inputs, keyed by input name, in the order they were first fixed. An empty dict when nothing is fixed, which is also how a method nobody ever fixed anything on reads. |
| `fixed[name].value` | The value every run of the app sends for that input, a `FixedInputValue` in the run wire's own shape, `{concept, content}`, exactly as it was fixed but for its files ([below](#files)). |
| `fixed[name].fixed_by_user_id` | The member who fixed this value last. |
| `fixed[name].fixed_at` | When this value was last fixed, ISO 8601 in UTC. |
| `updated_at` | When the map last changed, a fix or an unfix, or `None` when nothing was ever fixed. |

**The map is read entry by entry.** The answer must carry a string `method_id` and an object `fixed`; one that does not is an answer the SDK cannot read, raised as an `ApiResponseError` coded `client.response_unreadable`. Inside `fixed`, an entry that does not read as a `MethodFixedInput`, one whose `value` is not an object with a string `concept` and a `content` (`None` being a content), or whose `fixed_by_user_id` or `fixed_at` is not a string, is left out, and the others are kept, as the platform itself leaves out an entry it can no longer read rather than cost a host the others. An `updated_at` that is missing or not a string reads as `None`. Every model is extension-open: a field a later platform adds rides `model_extra`.

**Numbers stay as written.** A value's `content` comes back exactly as it was fixed, an integer as an `int` of any size and `3.0` as a `float`, and a fix sends it the same way.

## The routes

| Method | Route | Who | Answer |
|---|---|---|---|
| `get_method_fixed_inputs(method_id)` | `GET /v1/methods/{id}/fixed-inputs` | Every member, the runner role included | The map. |
| `fix_method_input(method_id, input_name, value, *, idempotency_key=None)` | `PUT /v1/methods/{id}/fixed-inputs/{input_name}` | `admin` and `member` | The map, the input fixed to `value`, replacing the value it held. |
| `unfix_method_input(method_id, input_name, *, idempotency_key=None)` | `DELETE /v1/methods/{id}/fixed-inputs/{input_name}` | `admin` and `member` | The map, the input no longer in it. An input that was not fixed answers the map unchanged. |

A runner reads the map because its host needs the values to send them; fixing an app's inputs is part of what its builders make, as its examples and layouts are, so a runner is refused the writes with a `403` `auth.forbidden` whose `params.requirement` is `member`.

**The body of a fix is closed.** The client sends `concept` and `content` and nothing else, so a value read back from the map, `fixed_map.fixed["language"].value`, can be passed as it is, a field a later platform added on it never being sent back. `content` is any JSON value the concept takes, as the run wire carries it: a text, a number, a dict, a file's `{"url": …}`, a list of them, or `None`. A stored file is named by its `pipelex-storage://` address in the organization.

**Each write takes an idempotency key.** `idempotency_key` is sent as the `Idempotency-Key` header, and nothing is sent when it is `None`. Either write sent again without a key is safe in itself, a fix writing the same value again and an unfix of an input no longer fixed changing nothing, but it lands over any write made in between: a fix whose answer was lost, retried after another builder fixed the same input, puts the older value back. Under the same key the hosted API answers the retry with the first write's stored answer and runs nothing. Generate one key per write, a `str(uuid.uuid4())` for instance, and keep it across that write's retries. The rest of the rule, a key's form and its `409` answers, is [a layout write's](./method-layouts.md).

## What a host does with the map

**What the runner sees.** The host hides from the run form every input the map fixes and that the version being run declares, and shows the rest.

**What a run sends.** The host merges the fixed values into the run's inputs before it calls `start` (or `execute`): for each name in `fixed`, `inputs[name]` is the value's `{concept, content}`, **under the person's own inputs**, so an input the person did give keeps the person's value. The run routes know nothing of fixed inputs, so the run's own record holds the whole truth of what ran, and its rerun, its history and an example saved from it read the inputs there.

```python
# `declared`: the fully qualified concept of each input the version being run declares, keyed by input name, read from
# its input form (`native.Text`); `persons_inputs`: what the person gave in the run form.
def qualified(ref: str) -> str:
    return ref if "." in ref else f"native.{ref}"


fixed_map = await client.get_method_fixed_inputs(method_id)
inputs: dict[str, object] = {}
for name, entry in fixed_map.fixed.items():
    # Only an input the version declares, under the concept it declares; anything else is stale.
    # `{concept, content}` alone: a field a later platform adds to the value is not a run input.
    if declared.get(name) == qualified(entry.value.concept):
        inputs[name] = {"concept": entry.value.concept, "content": entry.value.content}
inputs.update(persons_inputs)  # the person's own inputs win
```

**What the host leaves out.** The platform never compares a fixed value with the method's inputs, which change from one version to the next. The host sends a fixed value only for an input the version it runs declares, and treats a value whose concept differs from the one that version declares as stale: it leaves it out of the run, shows the input to the runner, and shows the builder that the value no longer fits. **Compare concepts in one spelling.** The input form names a concept fully qualified, `native.Text`, while a value is stored with the concept it was fixed under, which may be the bare code of a native concept, `Text`, so the host qualifies a bare code before comparing, as the example does, or a value fixed as `Text` would always read as stale. Fixing a value under the reference the input form gives avoids the question.

**Fixed values are a presentation of the app, not a guard.** A builder may still expose any input, and an API caller running the method directly gives every input itself.

## Files

Before it is stored, a value passes through the steps an example's save takes. Each stored file it holds with no `filename` is given the name of its record, so a host shows the file's name with no lookup. A file a run made is copied once into the organization's `assets/`, and the value holds the copy's address, so it never breaks when that run is purged. A fixed value records no file use, and a value naming a showcase's file or a logo is refused.

A copy of a method does not take its fixed inputs, nor does an export or an import between environments, and the method's erasure deletes its map.

## The refusals

The client refuses before sending, with `RequestArgumentError` (`client.argument_invalid`): a suffixed or otherwise unusable method id, as every method route does; an input name that is empty, `.` or `..`, holds a lone surrogate or is not a `str`, since it enters the path (`input_name`); a `value` that is not a `FixedInputValue` (`value`, `not_an_object`) , whose `concept` is empty (`concept`), or whose `content` holds a float that is not finite, NaN or an infinity, which no JSON spells (`content`, `not_finite`); and a malformed idempotency key. `FixedInputValue` itself requires a string `concept` and a `content`, `None` included. The platform judges the rest of the input name's and the value's shape.

The platform refuses the rest, each as an `ApiResponseError` whose problem's `code` names it, and stores nothing on any of them. Branch on the `code`, never on the status.

| Status | `code` | When |
|---|---|---|
| `404` | `pipelex.catalog.not_found` | On every route, an unknown method or another organization's, a public one included: an app's fixed values name its files, which a run in another organization could not read. |
| `409` | `pipelex.catalog.being_deleted` | On every route, while the method's deletion is pending, under way or stopped. |
| `403` | `auth.forbidden` | A write by a `runner`, its `params.requirement` `member`. |
| `422` | `request.invalid` | An input name that is not a snake_case identifier (`^[a-z][a-z0-9_]*$`) or is over 64 characters; a body breaking its shape: an unknown field, a blank `concept` or one over 256 characters, a lone UTF-16 surrogate, a `content` nesting more than 64 levels of objects and lists; and, naming `content`, a stored file that is neither an upload nor a run's file. |
| `403` | `pipelex.org.mismatch` | An address in another organization, refused as a run's input is. |
| `422` | `pipelex.storage.uri_invalid` | A malformed `pipelex-storage://` address. |
| `422` | `security.input_url_refused` | A `url` the runtime would read as a local path. |
| `422` | `pipelex.security.reserved_key` | A decoder marker in the content. |
| `422` | `input.reference_not_found` | A file a run made whose run was deleted. |
| `422` | `input.too_large` | A file a run made larger than one storage copy copies. |
| `413` | `request.too_large` | A map that would no longer fit in the one stored item that holds it, 400 KB with every value. A long reference belongs in a file, which the value then names. |
| `503` | `runtime.unavailable` | `retry` `yes`: the map kept changing under the write, or storage failed; nothing was written. |
| `409` | `request.idempotency_conflict`, `request.idempotency_key_in_use` | The key's own answers, as on every keyed write. |

**Discovery.** `GET /v1/version` does not announce the routes.
