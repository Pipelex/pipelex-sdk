"""Test data constants for the unit suite, grouped by what they stand for."""

import json
from typing import Any, ClassVar

from mthds.method_tree.file_entry import FileEntry


class RefusedRunBodies:
    """Problem documents the hosted API answers when it refuses to run a method, as raw text: a method refused at
    load with one problem item per fault, a run that failed at a pipe's combine step, and a run that failed on a
    model the deck does not serve. Their sentences are the runtime's own, from what the dev plane answered on
    2026-09-27; their members are the problem document's (`docs/errors.md`).
    """

    UNKNOWN_MODEL_DETAIL: ClassVar[str] = (
        "Pipe 'draft_pitch' (PipeLLM), field 'model': Model handle 'gpt-5.1' was not found in the model deck\n\n"
        "Did you mean: gpt-5.5, gpt-5.4, gpt-5.6-sol, gpt-5.4-pro, gpt-5.6-luna"
    )
    UNKNOWN_MODEL_NEXT_STEP: ClassVar[str] = "Fix each fault the problem's errors list, then validate the method again."
    UNKNOWN_MODEL_SUGGESTIONS: ClassVar[list[str]] = ["gpt-5.5", "gpt-5.4", "gpt-5.6-sol", "gpt-5.4-pro", "gpt-5.6-luna"]
    UNKNOWN_MODEL_AT_LOAD: ClassVar[str] = json.dumps(
        {
            "type": "https://mthds.ai/errors/method.invalid",
            "title": "The method does not validate",
            "status": 422,
            "detail": "The method does not validate.",
            "code": "method.invalid",
            "domain": "method",
            "retry": "no",
            "next_step": {"kind": "change_method", "detail": UNKNOWN_MODEL_NEXT_STEP},
            "request_id": "req_a3dd6900-7909-48d3-b551-0140e73ac7fc",
            "errors": [
                {
                    "code": "model.unknown",
                    "detail": UNKNOWN_MODEL_DETAIL,
                    "params": {"model": "gpt-5.1", "model_type": "llm", "suggestions": UNKNOWN_MODEL_SUGGESTIONS},
                    "location": {"pipe": "draft_pitch", "field": "model"},
                }
            ],
        },
        ensure_ascii=False,
    )

    COMBINE_FAILURE_DETAIL: ClassVar[str] = (
        "Pipe 'analyze_topics' failed (review_topics → analyze_topics): PipeParallel 'analyze_topics' cannot "
        "combine its branch results into its output 'TopicReview'. Branch 'draft_ideas' gives result 'ideas' as a list, "
        "'Idea[]', but field 'ideas' of 'TopicReview' holds a single item."
    )
    COMBINE_FAILURE_NEXT_STEP: ClassVar[str] = (
        "Declare the field as a list in the structure of 'TopicReview', with type 'list', item_type 'concept' and "
        "item_concept_ref 'Idea', or make branch 'draft_ideas' output a single 'Idea'."
    )
    COMBINE_FAILURE_AT_RUN: ClassVar[str] = json.dumps(
        {
            "type": "https://mthds.ai/errors/pipe.output_multiplicity",
            "title": "A pipe's output has the wrong multiplicity",
            "status": 422,
            "detail": COMBINE_FAILURE_DETAIL,
            "code": "pipe.output_multiplicity",
            "domain": "method",
            "retry": "no",
            "next_step": {"kind": "change_method", "detail": COMBINE_FAILURE_NEXT_STEP},
            "params": {"pipe": "analyze_topics", "output": "ideas", "declared": "single", "produced": "list"},
            "location": {"pipe": "analyze_topics"},
            "request_id": "req_d4212542-63a6-4ddb-87c9-4b968785c8c5",
        },
        ensure_ascii=False,
    )

    UNSERVED_MODEL_DETAIL: ClassVar[str] = (
        "Pipe 'condense_article' failed (digest_article → condense_article): Model handle 'gpt-5.1' was not found in the model deck."
    )
    UNSERVED_MODEL_NEXT_STEP: ClassVar[str] = "Change the model 'gpt-5.1' to an LLM the model deck serves."
    UNSERVED_MODEL_AT_RUN: ClassVar[str] = json.dumps(
        {
            "type": "https://mthds.ai/errors/model.unknown",
            "title": "The model is unknown",
            "status": 422,
            "detail": UNSERVED_MODEL_DETAIL,
            "code": "model.unknown",
            "domain": "method",
            "retry": "no",
            "next_step": {"kind": "change_model", "detail": UNSERVED_MODEL_NEXT_STEP},
            "params": {"model": "gpt-5.1", "model_type": "llm", "suggestions": []},
            "location": {"pipe": "condense_article"},
            "request_id": "req_b7d2c66f-b2d5-4dc7-bd4f-6cf98abfbdc0",
        },
        ensure_ascii=False,
    )


class PipeIOBodies:
    """`POST /v1/pipe-io` bodies, trimmed from what a local `pipelex-api` at `b4bafb8` (pipelex 0.70.0)
    answered on 2026-09-30 for a one-pipe bundle: a Document, a Text, and a structured `Dossier` whose
    optional `cover` is an Image. The JSON Schemas were shortened and each output's `presence`, which that
    runtime did not write, was added; every artifact member the standard declares is kept, so the bodies
    parse under the closed `mthds.protocol` models.
    """

    PIPE_REF: ClassVar[str] = "smoke.echo"
    TEXT_SCHEMA: ClassVar[dict[str, Any]] = {
        "properties": {"text": {"title": "Text", "type": "string"}},
        "required": ["text"],
        "title": "native.Text",
        "type": "object",
    }
    VALID: ClassVar[dict[str, Any]] = {
        "is_valid": True,
        "pipe_ref": "smoke.echo",
        "pipe_io_contracts": {
            "smoke.echo": {
                "inputs": {
                    "doc": {
                        "concept_ref": "native.Document",
                        "presence": "plain",
                        "multiplicity": "single",
                        "item_count": None,
                        "json_schema": {"properties": {"url": {"type": "string"}}, "required": ["url"], "title": "native.Document", "type": "object"},
                    },
                    "note": {
                        "concept_ref": "native.Text",
                        "presence": "plain",
                        "multiplicity": "single",
                        "item_count": None,
                        "json_schema": TEXT_SCHEMA,
                    },
                },
                "output": {
                    "concept_ref": "native.Text",
                    "multiplicity": "single",
                    "item_count": None,
                    "presence": "plain",
                    "optional": False,
                    "json_schema": TEXT_SCHEMA,
                },
            }
        },
        "input_form": {
            "smoke.echo": {
                "fields": [
                    {"kind": "document", "name": "doc", "concept_ref": "native.Document", "required": True, "presence": "plain", "gating": True},
                    {"kind": "prose", "name": "note", "concept_ref": "native.Text", "required": True, "presence": "plain", "gating": True},
                    {
                        "kind": "object",
                        "name": "dossier",
                        "concept_ref": "smoke.Dossier",
                        "required": True,
                        "presence": "plain",
                        "gating": True,
                        "fields": [
                            {"kind": "text", "name": "title", "required": True},
                            {"kind": "image", "name": "cover", "concept_ref": "native.Image", "required": False},
                        ],
                    },
                ]
            }
        },
        "output_form": {"smoke.echo": {"field": {"kind": "prose", "name": "output", "concept_ref": "native.Text", "required": True}}},
        "default_pipe_ref": "smoke.echo",
        "pending_signatures": [],
        "is_runnable": True,
    }
    INVALID: ClassVar[dict[str, Any]] = {
        "is_valid": False,
        "errors": [
            {
                "code": "method.input_unused",
                "detail": "Input 'doc' is declared but never read by the template.",
                "location": {"file": "smoke.mthds", "pipe": "smoke.echo", "input": "doc"},
            }
        ],
        "message": "1 validation error",
    }
    #: The selection refusals, as the runner answers them less the per-request `request_id`: the candidates, where
    #: there are any, are named in `detail` and in the problem's parameters.
    UNKNOWN_PIPE_REFUSAL: ClassVar[dict[str, Any]] = {
        "type": "https://mthds.ai/errors/request.pipe_not_found",
        "title": "The pipe was not found",
        "status": 422,
        "detail": "Pipe 'smoke.absent' not found in the submitted closure.",
        "code": "request.pipe_not_found",
        "domain": "input",
        "retry": "no",
        "next_step": {"kind": "change_input", "detail": "Check the pipe code for typos and make sure the bundle in scope declares it."},
        "params": {"pipe": "smoke.absent", "suggestions": []},
    }
    SEVERAL_MAIN_PIPES_REFUSAL: ClassVar[dict[str, Any]] = {
        "type": "https://mthds.ai/errors/request.pipe_unspecified",
        "title": "No pipe was named",
        "status": 422,
        "detail": "No `pipe_ref` was given and the closure declares several `main_pipe`s (alpha.run, beta.run) — name the pipe explicitly.",
        "code": "request.pipe_unspecified",
        "domain": "input",
        "retry": "no",
        "next_step": {"kind": "change_input", "detail": "Send a `pipe_ref` naming one of the declared `main_pipe`s."},
        "params": {"candidates": ["alpha.run", "beta.run"]},
    }
    #: A `422` that is not a selection: the request-shape refusal the runner renders for a malformed body.
    REQUEST_SHAPE_REFUSAL: ClassVar[dict[str, Any]] = {
        "type": "https://mthds.ai/errors/request.invalid",
        "title": "The request is invalid",
        "status": 422,
        "detail": "body: Value error, provide exactly one of `files` or `method_ref`",
        "code": "request.invalid",
        "domain": "input",
        "retry": "no",
        "next_step": {"kind": "change_input", "detail": "Correct the request and send it again."},
    }


class MethodVersionBodies:
    """A saved method and its published versions, as the platform serializes them (`MethodPublic`, `MethodDetail`,
    `MethodVersionSummary`, `MethodVersionDetail`).

    The draft and each version name a method tree by its digest, and a read lists the tree's files, each
    with a short-lived link to its bytes. The draft's token (`updated_at`) carries microseconds, which a
    client echoes verbatim.
    """

    DIGEST: ClassVar[str] = "sha256:5f8e2c9a41d07b3e6c1a9f20d4b8e7c35a6d1f0e9b2c4a7d8e3f1b0c6a9d2e47"
    OTHER_DIGEST: ClassVar[str] = "sha256:0d1c2b3a49586776a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f00f1e"
    TOKEN: ClassVar[str] = "2026-10-08T09:00:00.123456+00:00"
    #: A run's `source_digest`, the SHA-256 of the sources it sent as text: 64 hex digits, no `sha256:` prefix.
    SOURCE_DIGEST: ClassVar[str] = "5f8e2c9a41d07b3e6c1a9f20d4b8e7c35a6d1f0e9b2c4a7d8e3f1b0c6a9d2e47"

    SUMMARY: ClassVar[dict[str, Any]] = {
        "version": 3,
        "tree_digest": DIGEST,
        "crate_fingerprint": "a1b2c3",
        "runner_version": "0.80.0",
        "description": "Review a receipt",
        "published_at": "2026-10-08T09:00:00+00:00",
        "published_by": "user_1",
    }

    #: The tree's files in tree path order, each with a presigned link to its bytes.
    FILES: ClassVar[list[dict[str, Any]]] = [
        {
            "path": "helper.py",
            "sha256": "8ff436def1451285599a1b1ad70800493b8dcafde2912e1a38345633054e4c26",
            "size": 5,
            "url": "https://app-bucket.s3.amazonaws.com/org_1/blobs/8ff436def1451285599a1b1ad70800493b8dcafde2912e1a38345633054e4c26?X-Amz-Signature=abc",
            "expires_at": "2026-10-08T09:15:00+00:00",
        },
        {
            "path": "main.mthds",
            "sha256": "16c322ec9ceeb29cf54ef4553f087cba1683c3f20f3bf334e49ccc2ad0ecba3e",
            "size": 19,
            "url": "https://app-bucket.s3.amazonaws.com/org_1/blobs/16c322ec9ceeb29cf54ef4553f087cba1683c3f20f3bf334e49ccc2ad0ecba3e?X-Amz-Signature=def",
            "expires_at": "2026-10-08T09:15:00+00:00",
        },
    ]

    METHOD: ClassVar[dict[str, Any]] = {
        "method_id": "mt_receipts01",
        "org_id": "org_1",
        "created_by_user_id": "user_1",
        "name": "Receipt review",
        "input_data": {"total": 1},
        "pipe_output": None,
        "description": "Review a receipt",
        "created_at": "2026-10-01T09:00:00+00:00",
        "updated_at": TOKEN,
        "deletion_state": None,
        "draft_digest": DIGEST,
        "latest_version": 3,
        "latest_published": SUMMARY,
    }

    METHOD_DETAIL: ClassVar[dict[str, Any]] = {**METHOD, "files": FILES}

    NEVER_PUBLISHED: ClassVar[dict[str, Any]] = {**METHOD, "latest_version": None, "latest_published": None}

    VERSION: ClassVar[dict[str, Any]] = {**SUMMARY, "method_id": "mt_receipts01", "files": FILES}

    INVALID_VERDICT: ClassVar[dict[str, Any]] = {
        "is_valid": False,
        "message": "The bundle does not validate.",
        "errors": [{"code": "method.signature_mismatch", "detail": "Pipe 'review' has no output.", "location": {"pipe": "review"}}],
    }


class MethodCopyBodies:
    """A method copied into another organization, as the platform serializes it (`MethodCopied`, `MethodCopyRefused`),
    and the original a copy names (`MethodCopiedFrom`).

    `@pipelex/sdk`'s `tests/method-copies.test.ts` answers its client with the same documents.
    """

    KEY: ClassVar[str] = "0c7e1a4f-5b2d-4e8a-9f61-3d2c7b8a1e05"
    DIGEST: ClassVar[str] = "sha256:5f8e2c9a41d07b3e6c1a9f20d4b8e7c35a6d1f0e9b2c4a7d8e3f1b0c6a9d2e47"

    COPIED_FROM: ClassVar[dict[str, Any]] = {"org_id": "org_personal", "method_id": "mt_receipts01", "draft_digest": DIGEST}

    #: The copy: a new, unpublished method of the destination.
    COPY: ClassVar[dict[str, Any]] = {
        "method_id": "mt_copy01",
        "org_id": "org_team",
        "created_by_user_id": "user_1",
        "name": "Receipt review",
        "input_data": {"photo": {"url": "pipelex-storage://org_team/assets/1b2c.png"}},
        "pipe_output": None,
        "description": "Review a receipt",
        "created_at": "2026-10-23T09:00:00+00:00",
        "updated_at": "2026-10-23T09:00:00+00:00",
        "deletion_state": None,
        "draft_digest": DIGEST,
        "latest_version": None,
        "latest_published": None,
        "copied_from": COPIED_FROM,
    }

    COPIED: ClassVar[dict[str, Any]] = {"outcome": "copied", "method": COPY, "examples_copied": 2, "stored_files_copied": 1}

    REFUSED: ClassVar[dict[str, Any]] = {
        "outcome": "refused",
        "reason": "bundle_names_other_storage",
        "message": "main.mthds names a stored file the destination cannot read; remove or replace it, then copy again.",
        "references": [{"path": "main.mthds", "uri": "pipelex-storage://org_personal/assets/logo.png"}],
    }

    LIMIT: ClassVar[dict[str, Any]] = {"name": "max_stored_files", "value": 200, "reached": 201}


class MethodLayoutBodies:
    """A layout stored beside a published version, as a producer writes it and as the platform answers the write and
    carries it on a validate by `method_id` naming `layouts` (`MethodLayout`).

    `@pipelex/sdk`'s `tests/method-layouts.test.ts` answers its client with the same documents.
    """

    DIGEST: ClassVar[str] = "sha256:5f8e2c9a41d07b3e6c1a9f20d4b8e7c35a6d1f0e9b2c4a7d8e3f1b0c6a9d2e47"

    #: The layout a producer writes: two JSON patch lines over the composer catalog.
    JSONL: ClassVar[str] = '{"op":"add","path":"/root","value":"page"}\n{"op":"add","path":"/elements/page","value":{"type":"Stack","children":[]}}'

    #: The write's idempotency key, as `@pipelex/sdk`'s test sends it.
    KEY: ClassVar[str] = "layout-write-7f3a"

    PROVENANCE: ClassVar[dict[str, Any]] = {
        "producer": "pipelex-method",
        "model": "claude-4.8-opus",
        "seed": "a quiet ledger",
        "shell": "spotlight",
        "repair_rounds": 1,
    }

    #: The write's body, every field given.
    INPUT: ClassVar[dict[str, Any]] = {
        "tree_digest": DIGEST,
        "pipe_ref": "receipts.review_receipt",
        "catalog": "composer",
        "prompt_hash": "a1b2c3d4e5f6",
        "jsonl": JSONL,
        "provenance": PROVENANCE,
    }

    #: The layout as stored.
    STORED: ClassVar[dict[str, Any]] = {
        "pipe_ref": "receipts.review_receipt",
        "catalog": "composer",
        "prompt_hash": "a1b2c3d4e5f6",
        "tree_digest": DIGEST,
        "jsonl": JSONL,
        "provenance": PROVENANCE,
        "stored_at": "2026-11-08T09:00:00.123456+00:00",
        "sample_json": None,
    }

    #: A written sample of the result, as one JSON text.
    SAMPLE_JSON: ClassVar[str] = '{"merchant":"Corner Bakery","total":12.5}'

    #: The method as the platform answers the switch: its own fields and the list as held.
    SWITCHED_METHOD: ClassVar[dict[str, Any]] = {
        "method_id": "mt_receipts01",
        "org_id": "org_team",
        "created_by_user_id": "user_1",
        "name": "Receipts",
        "created_at": "2026-11-01T09:00:00+00:00",
        "updated_at": "2026-11-02T09:00:00+00:00",
        "draft_digest": DIGEST,
        "latest_version": 3,
        "latest_published": None,
        "layouts_off": ["composer"],
    }

    #: The key a write of the switch sends.
    OFF_KEY: ClassVar[str] = "off-1"

    #: An older layout of the same content, written under another prompt and no shell.
    OLDER: ClassVar[dict[str, Any]] = {
        **STORED,
        "prompt_hash": "0f0e0d0c0b0a",
        "provenance": {**PROVENANCE, "seed": None, "shell": None, "repair_rounds": 0},
        "stored_at": "2026-11-07T09:00:00+00:00",
    }

    #: A valid verdict of a validate by `method_id`, before the platform adds any layout.
    VALID_VERDICT: ClassVar[dict[str, Any]] = {
        "is_valid": True,
        "bundle_blueprint": {"domain": "receipts"},
        "pipe_io_contracts": {},
        "input_form": {},
        "liftable_pipes": [],
        "graph_spec": None,
        "validated_pipes": [{"pipe_ref": "receipts.review_receipt", "status": "SUCCESS"}],
        "warnings": [],
        "pending_signatures": [],
        "is_runnable": True,
        "message": "MTHDS content validated successfully",
        "rendered_markdown": "# Valid",
    }


class PublicMethodBodies:
    """Public methods and the template catalog, as the platform serializes them (`MethodTemplatePage`,
    `MethodCategoryList`, `PublicMethodDetail`, `PublicMethodVersionSummary`, `PublicMethodVersionDetail`), and a method its owner reads
    with its visibility, its categories and its version's thumbnails.

    `@pipelex/sdk`'s `tests/public-methods.test.ts` answers its client with the same documents.
    """

    DIGEST: ClassVar[str] = "sha256:5f8e2c9a41d07b3e6c1a9f20d4b8e7c35a6d1f0e9b2c4a7d8e3f1b0c6a9d2e47"
    TOKEN: ClassVar[str] = "2026-11-07T08:00:00.123456+00:00"
    SIGNED: ClassVar[str] = "X-Amz-Signature=deadbeef"

    THUMBNAIL: ClassVar[dict[str, Any]] = {
        "path": "thumbnails/card.png",
        "media_type": "image/png",
        "width": 1600,
        "height": 800,
        "sha256": "8ff436def1451285599a1b1ad70800493b8dcafde2912e1a38345633054e4c26",
    }

    #: A template as the catalog serves it, its thumbnail with a signed link.
    TEMPLATE: ClassVar[dict[str, Any]] = {
        "method_id": "mt_cv01",
        "name": "CV Analyzer",
        "description": "Analyze a CV against a job offer",
        "latest_version": 1,
        "categories": ["human-resources"],
        "organization_name": "Dev Templates",
        "thumbnails": [
            {
                **THUMBNAIL,
                "url": f"https://app-bucket.s3.amazonaws.com/org_t/blobs/{THUMBNAIL['sha256']}?{SIGNED}",
                "expires_at": "2026-11-07T09:15:00+00:00",
            }
        ],
    }

    CATEGORIES: ClassVar[list[dict[str, Any]]] = [
        {"slug": "finance", "label": "Finance", "labels": {"en": "Finance", "fr": "Finance"}},
        {"slug": "human-resources", "label": "Human resources", "labels": {"en": "Human resources", "fr": "Ressources humaines"}},
    ]

    #: The catalog's whole list: a category no template shows, and one stored before French.
    CATEGORY_LIST: ClassVar[dict[str, Any]] = {
        "categories": [
            {"slug": "legal", "label": "Legal", "labels": {"en": "Legal", "fr": "Juridique"}},
            *CATEGORIES,
            {"slug": "product", "label": "Product", "labels": {"en": "Product"}},
        ]
    }

    PAGE: ClassVar[dict[str, Any]] = {"items": [TEMPLATE], "next_cursor": None, "ordering": "default", "categories": CATEGORIES}

    #: A published version as its owner reads it.
    SUMMARY: ClassVar[dict[str, Any]] = {
        "version": 2,
        "tree_digest": DIGEST,
        "crate_fingerprint": "a1b2c3",
        "runner_version": "0.97.0",
        "description": "Count the words of a text",
        "categories": ["general", "marketing"],
        "thumbnails": [THUMBNAIL],
        "published_at": "2026-11-07T09:00:00+00:00",
        "published_by": "user_owner",
    }

    #: The same version as another organization reads it: no publisher.
    PUBLIC_SUMMARY: ClassVar[dict[str, Any]] = {key: value for key, value in SUMMARY.items() if key != "published_by"}

    FILES: ClassVar[list[dict[str, Any]]] = [
        {
            "path": "main.mthds",
            "sha256": "16c322ec9ceeb29cf54ef4553f087cba1683c3f20f3bf334e49ccc2ad0ecba3e",
            "size": 19,
            "url": f"https://app-bucket.s3.amazonaws.com/org_owner/blobs/16c322ec?{SIGNED}",
            "expires_at": "2026-11-07T09:15:00+00:00",
        }
    ]

    #: Another organization's public method, as a reader outside it reads it.
    PUBLIC_METHOD: ClassVar[dict[str, Any]] = {
        "method_id": "mt_stats01",
        "org_id": "org_owner",
        "name": "Text stats",
        "description": "Count the words of a text",
        "categories": ["general", "marketing"],
        "created_at": "2026-11-01T09:00:00+00:00",
        "latest_version": 2,
        "latest_published": PUBLIC_SUMMARY,
        "visibility": "public",
        "files": FILES,
    }

    #: The same method as its owner reads it.
    OWN_METHOD: ClassVar[dict[str, Any]] = {
        "method_id": "mt_stats01",
        "org_id": "org_owner",
        "created_by_user_id": "user_owner",
        "name": "Text stats",
        "input_data": {"text": "hello"},
        "pipe_output": None,
        "description": "Count the words of a text",
        "categories": ["general", "marketing"],
        "created_at": "2026-11-01T09:00:00+00:00",
        "updated_at": TOKEN,
        "deletion_state": None,
        "draft_digest": DIGEST,
        "latest_version": 2,
        "latest_published": SUMMARY,
        "copied_from": None,
        "visibility": "public",
        "files": FILES,
    }

    #: A copy of another organization's public method, which names the version it took.
    COPIED_FROM_VERSION: ClassVar[dict[str, Any]] = {"org_id": "org_owner", "method_id": "mt_stats01", "draft_digest": None, "version": 2}

    VALID_VERDICT: ClassVar[dict[str, Any]] = {"is_valid": True, "is_runnable": True}


class MethodShowcaseBodies:
    """A method's showcases, as the platform serializes them (`MethodShowcaseSummary`, `MethodShowcaseDetail`, the freeze's verdict).

    `@pipelex/sdk`'s `tests/method-showcases.test.ts` answers its client with the same documents.
    """

    METHOD_ID: ClassVar[str] = "mt_receipts01"
    SHOWCASE_ID: ClassVar[str] = "sc_0192b3c4-d5e6-7f80-9a1b-2c3d4e5f6a7b"
    DIGEST: ClassVar[str] = "sha256:5f8e2c9a41d07b3e6c1a9f20d4b8e7c35a6d1f0e9b2c4a7d8e3f1b0c6a9d2e47"
    SIGNATURE: ClassVar[str] = "X-Amz-Signature=fixture-signature"

    #: The freeze's body, every member given.
    FREEZE: ClassVar[dict[str, Any]] = {"run_id": "run_1", "name": "March receipt"}

    SUMMARY: ClassVar[dict[str, Any]] = {
        "showcase_id": SHOWCASE_ID,
        "name": "March receipt",
        "pipe_ref": "receipts.review_receipt",
        "tree_digest": DIGEST,
        "frozen_at": "2026-11-09T09:00:00+00:00",
    }

    #: An older showcase of the same method, as the holder's list reads it.
    OLDER: ClassVar[dict[str, Any]] = {**SUMMARY, "showcase_id": "sc_0192b3c4-d5e6-7f80-9a1b-000000000000", "name": "February receipt"}

    FILE: ClassVar[dict[str, Any]] = {
        "address": f"pipelex-storage://org_1/{METHOD_ID}/showcases/{SHOWCASE_ID}/files/abc.pdf",
        "file_name": "abc.pdf",
        "media_type": "application/pdf",
        "size_bytes": 2048,
        "url": f"https://app-bucket.s3.amazonaws.com/org_1/{METHOD_ID}/showcases/{SHOWCASE_ID}/files/abc.pdf?{SIGNATURE}",
    }

    DOCUMENT: ClassVar[dict[str, Any]] = {
        "inputs": {"receipt": {"url": FILE["address"]}, "total": 3, "rate": 3.5},
        "main_stuff": {"merchant": "Corner Bakery"},
        "input_form": {"receipts.review_receipt": {}},
        "output_form": {"receipts.review_receipt": {}},
        "pipe_io_contracts": {"receipts.review_receipt": {}},
    }

    DETAIL: ClassVar[dict[str, Any]] = {**SUMMARY, "document": DOCUMENT, "files": [FILE]}


class MethodExampleBodies:
    """A method's saved examples, as the platform serializes them (`MethodExample`, `MethodExamplePage`).

    The inputs hold an integer and a float, which an example returns exactly as they were saved.
    """

    METHOD_ID: ClassVar[str] = "mt_receipts01"
    EXAMPLE_ID: ClassVar[str] = "ex_0192b3c4-d5e6-7f80-9a1b-2c3d4e5f6a7b"

    INPUTS: ClassVar[dict[str, Any]] = {"receipt": {"url": "pipelex-storage://org_1/receipt.pdf"}, "total": 3, "rate": 3.5}

    EXAMPLE: ClassVar[dict[str, Any]] = {
        "example_id": EXAMPLE_ID,
        "method_id": METHOD_ID,
        "name": "March receipt",
        "inputs": INPUTS,
        "input_revision": 2,
        "latest_run_id": "run_1",
        "showcase_id": None,
        "created_by_user_id": "user_1",
        "created_at": "2026-10-12T09:00:00+00:00",
        "updated_at": "2026-10-12T10:00:00+00:00",
        "kept_by_assistant": False,
    }

    #: The same example after an edit of its inputs: the next revision, with no latest run.
    REVISED: ClassVar[dict[str, Any]] = {**EXAMPLE, "inputs": {"total": 4}, "input_revision": 3, "latest_run_id": None}


class FileBodies:
    """An organization's files, as the platform serializes them (`FileSummary`, `FilePublic`, `FileDetail`, the links,
    an archive, a run's files and the copy into a draft), copied from `platform/docs/files.md`'s own examples.
    """

    FILE_ID: ClassVar[str] = "fl_0199a2b3"
    URI: ClassVar[str] = "pipelex-storage://org_1/assets/5f0c.pdf"
    SIGNED_URL: ClassVar[str] = "https://files.s3.amazonaws.com/org_1/assets/5f0c.pdf?X-Amz-Signature=deadbeef"
    ARCHIVE_ID: ClassVar[str] = "arc_5f0c2d1e-8b3a-4c6e-9d2f-1a7b3c4d5e6f"
    ARCHIVE_URL: ClassVar[str] = "https://archives.s3.amazonaws.com/org_1/arc_5f0c2d1e.zip?X-Amz-Signature=deadbeef"

    SUMMARY: ClassVar[dict[str, Any]] = {
        "file_id": FILE_ID,
        "uri": URI,
        "name": "March invoice.pdf",
        "media_type": "application/pdf",
        "format": "pdf",
        "size": 48213,
        "kind": "uploaded",
        "origin": {"surface": "app", "run_id": None, "method_id": None, "method_version": None},
        "created_at": "2026-10-22T09:14:03.120000+00:00",
        "created_by": "user_1",
    }

    RECORD: ClassVar[dict[str, Any]] = {
        **SUMMARY,
        "source_uri": None,
        "original_name": "March invoice.pdf",
        "sha256": "5f0c" * 16,
        "role": None,
        "state": "stored",
    }

    OUTPUT_RECORD: ClassVar[dict[str, Any]] = {
        **RECORD,
        "file_id": "fl_out",
        "uri": "pipelex-storage://org_1/mt_abc/run_7/outputs/summary.docx",
        "name": "summary.docx",
        "original_name": "summary.docx",
        "media_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "format": "docx",
        "kind": "generated",
        "role": "final",
        "sha256": None,
        "origin": {"surface": None, "run_id": "run_7", "method_id": "mt_abc", "method_version": 3},
    }

    DETAIL: ClassVar[dict[str, Any]] = {
        **RECORD,
        "method_ids": ["mt_abc"],
        "uses": {
            "items": [
                {
                    "uri": URI,
                    "holder_type": "example",
                    "holder_id": "ex_1",
                    "method_id": "mt_abc",
                    "created_at": "2026-10-22T10:00:00+00:00",
                    "created_by": "user_1",
                    "method_version": None,
                },
                {
                    "uri": URI,
                    "holder_type": "run",
                    "holder_id": "run_7",
                    "method_id": "mt_abc",
                    "created_at": "2026-10-22T11:00:00+00:00",
                    "created_by": None,
                    "method_version": 3,
                },
            ],
            "next_cursor": "u2",
        },
    }

    LINKED: ClassVar[dict[str, Any]] = {
        "file_id": FILE_ID,
        "uri": URI,
        "name": "March invoice.pdf",
        "media_type": "application/pdf",
        "url": SIGNED_URL,
        "expires_at": "2026-10-22T09:29:03Z",
        "error": None,
    }

    REFUSED_LINK: ClassVar[dict[str, Any]] = {
        "file_id": "fl_gone",
        "uri": None,
        "name": None,
        "media_type": None,
        "url": None,
        "expires_at": None,
        "error": {"code": "not_found", "detail": "No file fl_gone in this organization."},
    }

    QUEUED_ARCHIVE: ClassVar[dict[str, Any]] = {
        "archive_id": ARCHIVE_ID,
        "name": "March invoices.zip",
        "state": "queued",
        "source": "files",
        "run_id": None,
        "file_count": 2,
        "total_bytes": 3145728,
        "created_at": "2026-10-23T09:00:00.000000Z",
        "expires_at": "2026-10-24T09:00:00.000000Z",
        "archive_bytes": None,
        "ready_at": None,
        "failure": None,
        "url": None,
        "url_expires_at": None,
    }

    READY_ARCHIVE: ClassVar[dict[str, Any]] = {
        **QUEUED_ARCHIVE,
        "state": "ready",
        "archive_bytes": 3101422,
        "ready_at": "2026-10-23T09:00:07.512330Z",
        "url": ARCHIVE_URL,
        "url_expires_at": "2026-10-23T09:15:41.000000Z",
    }

    ARCHIVE_TOO_LARGE: ClassVar[dict[str, Any]] = {
        "type": "https://docs.pipelex.com/errors/pipelex.files.archive_too_large",
        "title": "Archive too large",
        "status": 422,
        "detail": "An archive holds at most 2000000000 bytes; this selection adds up to 2147483648.",
        "code": "pipelex.files.archive_too_large",
        "domain": "input",
        "retry": "no",
        "next_step": {"kind": "change_input", "detail": "Select fewer or smaller files."},
        "limit": {"name": "max_total_bytes", "value": 2000000000, "reached": 2147483648},
    }

    RUN_FILES_PAGE: ClassVar[dict[str, Any]] = {
        "pipeline_run_id": "run_7",
        "state": "listed",
        "inputs": [{"mark": "input", "input_name": "invoice", "uri": URI, "file": RECORD}],
        "outputs": [{"mark": "final", "input_name": None, "uri": OUTPUT_RECORD["uri"], "file": OUTPUT_RECORD}],
        "intermediates": [],
        "links": [
            {
                "input_name": "logo",
                "url": "https://example.com/logo.png",
                "warning": "Replaying this run needs this link to still serve the same file.",
            }
        ],
        "next_cursor": "c2",
    }

    METHOD: ClassVar[dict[str, Any]] = {
        "method_id": "mt_abc",
        "name": "Invoices",
        "org_id": "org_1",
        "created_by_user_id": "user_1",
        "created_at": "2026-10-20T09:00:00+00:00",
        "updated_at": "2026-10-23T09:00:00+00:00",
        "draft_digest": "sha256:" + "a" * 64,
    }

    DRAFT_COPY: ClassVar[dict[str, Any]] = {
        "blob": "copied",
        "file": {"path": "assets/logo.png", "sha256": "b" * 64, "size": 18342},
        "method": METHOD,
    }


class ModelCheckBodies:
    """Bodies of `GET /v1/models/check`, shaped as pipelex 0.78.0's own `ModelReferenceVerdict` writes them.

    Every verdict field is present, and a match carries exactly the fields of the verdict's kind; each
    verdict validates against the runner's closed models. The refusals are what `pipelex-api` 0.78.0's
    problem builder renders for the check, with the `detail` of the reference refusal shortened.
    """

    RESOLVED_PRESET: ClassVar[dict[str, Any]] = {
        "reference": "$writing-factual",
        "kind": "preset",
        "name": "writing-factual",
        "category": "llm",
        "resolution": "resolved",
        "matches": [
            {
                "category": "llm",
                "resolves_to": "claude-4.8-opus",
                "target": "@default-premium",
                "description": "Factual writing with high accuracy",
            }
        ],
        "suggestions": [],
        "other_kinds": [],
        "other_categories": [],
    }
    RESOLVED_ALIAS: ClassVar[dict[str, Any]] = {
        "reference": "@best-claude",
        "kind": "alias",
        "name": "best-claude",
        "category": None,
        "resolution": "resolved",
        "matches": [{"category": "llm", "resolves_to": "claude-4.8-opus", "target": "claude-4.8-opus"}],
        "suggestions": [],
        "other_kinds": [],
        "other_categories": [],
    }
    RESOLVED_WATERFALL: ClassVar[dict[str, Any]] = {
        "reference": "~robust-llm",
        "kind": "waterfall",
        "name": "robust-llm",
        "category": "llm",
        "resolution": "resolved",
        "matches": [{"category": "llm", "resolves_to": "claude-4.8-opus", "fallbacks": ["claude-4.8-opus", "gpt-5.5"]}],
        "suggestions": [],
        "other_kinds": [],
        "other_categories": [],
    }
    RESOLVED_HANDLE: ClassVar[dict[str, Any]] = {
        "reference": "claude-4.8-opus",
        "kind": "handle",
        "name": "claude-4.8-opus",
        "category": None,
        "resolution": "resolved",
        "matches": [{"category": "llm", "resolves_to": "claude-4.8-opus", "via": ["@best-claude", "~robust-llm"]}],
        "suggestions": [],
        "other_kinds": [],
        "other_categories": [],
    }
    #: A preset of the deck asked in a category it is not defined in.
    NOT_FOUND_IN_CATEGORY: ClassVar[dict[str, Any]] = {
        "reference": "$writing-factual",
        "kind": "preset",
        "name": "writing-factual",
        "category": "img_gen",
        "resolution": "not_found",
        "matches": [],
        "suggestions": [],
        "other_kinds": [],
        "other_categories": ["llm"],
    }
    #: A misspelt alias, asked in every category.
    NOT_FOUND_MISSPELT: ClassVar[dict[str, Any]] = {
        "reference": "@best-cluade",
        "kind": "alias",
        "name": "best-cluade",
        "category": None,
        "resolution": "not_found",
        "matches": [],
        "suggestions": ["@best-claude"],
        "other_kinds": [],
        "other_categories": [],
    }
    INVALID_REFERENCE_REFUSAL: ClassVar[dict[str, Any]] = {
        "type": "https://mthds.ai/errors/request.invalid",
        "title": "The request is invalid",
        "status": 422,
        "detail": "Waterfall reference '~' has no name after '~' prefix",
        "code": "request.invalid",
        "domain": "input",
        "retry": "no",
        "next_step": {"kind": "change_input", "detail": "Correct the model reference and send it again."},
        "location": {"field": "reference"},
    }
    INVALID_CATEGORY_REFUSAL: ClassVar[dict[str, Any]] = {
        "type": "https://mthds.ai/errors/request.invalid",
        "title": "The request is invalid",
        "status": 422,
        "detail": "Invalid model category. Valid values: doc_gen, extract, img_gen, judgment, llm, search",
        "code": "request.invalid",
        "domain": "input",
        "retry": "no",
        "next_step": {"kind": "change_input", "detail": "Name one of the valid model categories."},
        "location": {"field": "category"},
    }
    REPEATED_PARAMETER_REFUSAL: ClassVar[dict[str, Any]] = {
        "type": "https://mthds.ai/errors/request.invalid",
        "title": "The request is invalid",
        "status": 422,
        "detail": "The `reference` query parameter accepts a single value",
        "code": "request.invalid",
        "domain": "input",
        "retry": "no",
        "next_step": {"kind": "change_input", "detail": "Send the parameter once."},
        "location": {"field": "reference"},
    }


class MalformedInputFormData:
    """What the malformed input-form cases send beside the shared case file's answer."""

    FILES: ClassVar[dict[str, FileEntry]] = {"smoke.mthds": 'domain = "smoke"'}
    # The problem code the client gives a 2xx it cannot read, and `@pipelex/sdk` its `InputPreparationError`.
    UNREADABLE_CODE: ClassVar[str] = "client.response_unreadable"


class IdempotencyKeyData:
    """A run start's idempotency key, and what the hosted API answers about one.

    The two refusals are the platform's problem documents for a key: one an earlier start under the same
    key and body still holds (`request.idempotency_key_in_use`, sent with `Retry-After`), and one used before with
    another body (`request.idempotency_conflict`). `@pipelex/sdk`'s `tests/start-idempotency-key.test.ts` answers
    its client with the same codes.
    """

    KEY: ClassVar[str] = "5f0c6a52-2d3e-4c8b-9a51-7e1f0b6c2d44"
    ACK: ClassVar[dict[str, Any]] = {"pipeline_run_id": "run-1", "state": "STARTED", "created_at": "t0"}
    KEY_IN_USE: ClassVar[dict[str, Any]] = {
        "type": "https://mthds.ai/errors/request.idempotency_key_in_use",
        "title": "The idempotency key is in use",
        "status": 409,
        "code": "request.idempotency_key_in_use",
        "detail": "An earlier request with idempotency key 'k' and the same body is still being processed.",
        "domain": "runtime",
        "retry": "yes",
        "next_step": {"kind": "wait", "detail": "Wait for the earlier request to finish, then send the request again."},
    }
    KEY_USED_WITH_ANOTHER_BODY: ClassVar[dict[str, Any]] = {
        "type": "https://mthds.ai/errors/request.idempotency_conflict",
        "title": "The idempotency key was used with another request",
        "status": 409,
        "code": "request.idempotency_conflict",
        "detail": "The idempotency key 'k' was already used with a different request body.",
        "domain": "input",
        "retry": "no",
        "next_step": {"kind": "change_input", "detail": "Send the request under a new idempotency key."},
    }
    # Keys a start refuses before sending anything, each with the words that say what is wrong with it.
    MALFORMED_KEYS: ClassVar[list[tuple[str, object, str]]] = [
        ("empty", "", "this one is empty"),
        ("a space", "run 42", "this one holds a character outside visible ASCII"),
        ("a line break", "k\r\nX-Injected: 1", "this one holds a character outside visible ASCII"),
        ("a character outside ASCII", "clé-42", "this one holds a character outside visible ASCII"),
        ("too long", "k" * 256, "this one is 256 characters long"),
        ("not a string", 42, "this one is not a string"),
    ]
    # Keys a start sends as they are: the longest, every visible ASCII character, and the shortest.
    VALID_KEYS: ClassVar[list[str]] = ["k" * 255, "!\"#$%&'()*+,-./0123456789:;<=>?@AZ[\\]^_`az{|}~", "k"]


class RunProgressBodies:
    """Progress snapshots as the hosted API's `GET /v1/runs/{id}/progress` answers them.

    `WORKED_EXAMPLE` is the contract's own worked example, copied member for member from the section
    "Run progress" of the platform API spec (`conformance/specs/pipelex-platform-api.md`): a run of
    `filings.review_filings` over three filings, taken mid-run, with item 2's second step retried and item 3
    stuck. `@pipelex/sdk`'s `tests/run-progress.test.ts` reads part of the same example.
    """

    STUCK_MESSAGE: ClassVar[str] = "One of this run's batch branches, …, has failed 4 times in a row, so the run is not making progress. …"
    STUCK: ClassVar[dict[str, Any]] = {
        "reason": "workflow_task_failing",
        "message": STUCK_MESSAGE,
        "failed_attempts": 4,
        "failing_since": "2026-10-12T09:30:33.480Z",
        "ends_at": "2026-10-12T09:45:33.480Z",
    }
    #: The problem the platform serves for a failure only the engine observed, the retried attempt of item 2's
    #: second step: `runtime.unexpected`, in the caller's view.
    RETRIED_PROBLEM: ClassVar[dict[str, Any]] = {
        "type": "https://mthds.ai/errors/runtime.unexpected",
        "title": "An unexpected error occurred",
        "detail": "The runtime met an unexpected error.",
        "code": "runtime.unexpected",
        "domain": "runtime",
        "retry": "no",
        "next_step": {"kind": "report", "detail": "Report this to whoever runs the runtime."},
    }
    WORKED_EXAMPLE: ClassVar[dict[str, Any]] = {
        "pipeline_run_id": "run_7Qd2kV",
        "mode": "live",
        "status": "running",
        "version": 26,
        "assembled_at": "2026-10-12T09:31:20.512Z",
        "summary": (
            "Running summarize_filing_batch (step 3 of 4): 1 of 3 items done, 2 running; "
            "not progressing at summarize_filing (step 3 of 4, item 3 of 3) after 4 failed attempts"
        ),
        "degradation": STUCK,
        "invocations": [
            {
                "path": "filings.review_filings",
                "pipe_code": "review_filings",
                "pipe_ref": "filings.review_filings",
                "pipe_type": "PipeSequence",
                "status": "running",
                "started_at": "2026-10-12T09:30:00.104Z",
                "ended_at": None,
                "step_count": 4,
            },
            {
                "path": "filings.review_filings/step_1",
                "pipe_code": "extract_filings",
                "pipe_ref": "filings.extract_filings",
                "pipe_type": "PipeExtract",
                "status": "succeeded",
                "started_at": "2026-10-12T09:30:00.131Z",
                "ended_at": "2026-10-12T09:30:06.870Z",
            },
            {
                "path": "filings.review_filings/step_2",
                "pipe_code": "choose_depth",
                "pipe_ref": "filings.choose_depth",
                "pipe_type": "PipeCondition",
                "status": "succeeded",
                "started_at": "2026-10-12T09:30:06.902Z",
                "ended_at": "2026-10-12T09:30:19.415Z",
                "condition": {"selected_outcome": "detailed"},
            },
            {
                "path": "filings.review_filings/step_2/outcome_detailed",
                "pipe_code": "deep_checks",
                "pipe_ref": "filings.deep_checks",
                "pipe_type": "PipeParallel",
                "status": "succeeded",
                "started_at": "2026-10-12T09:30:07.020Z",
                "ended_at": "2026-10-12T09:30:19.401Z",
                "branch_count": 2,
            },
            {
                "path": "filings.review_filings/step_2/outcome_detailed/branch_1",
                "pipe_code": "check_figures",
                "pipe_ref": "filings.check_figures",
                "pipe_type": "PipeLLM",
                "status": "succeeded",
                "started_at": "2026-10-12T09:30:07.034Z",
                "ended_at": "2026-10-12T09:30:15.660Z",
            },
            {
                "path": "filings.review_filings/step_2/outcome_detailed/branch_2",
                "pipe_code": "check_wording",
                "pipe_ref": "filings.check_wording",
                "pipe_type": "PipeLLM",
                "status": "succeeded",
                "started_at": "2026-10-12T09:30:07.036Z",
                "ended_at": "2026-10-12T09:30:19.388Z",
            },
            {
                "path": "filings.review_filings/step_3",
                "pipe_code": "summarize_filing_batch",
                "pipe_ref": "filings.summarize_filing_batch",
                "pipe_type": "PipeBatch",
                "status": "running",
                "started_at": "2026-10-12T09:30:19.440Z",
                "ended_at": None,
                "batch": {"total": 3, "done": 1, "running": 2, "failed": 0},
            },
            {
                "path": "filings.review_filings/step_3/item_1",
                "pipe_code": "summarize_filing",
                "pipe_ref": "filings.summarize_filing",
                "pipe_type": "PipeSequence",
                "status": "succeeded",
                "started_at": "2026-10-12T09:30:19.611Z",
                "ended_at": "2026-10-12T09:30:41.022Z",
                "step_count": 2,
            },
            {
                "path": "filings.review_filings/step_3/item_1/step_1",
                "pipe_code": "read_filing",
                "pipe_ref": "filings.read_filing",
                "pipe_type": "PipeLLM",
                "status": "succeeded",
                "started_at": "2026-10-12T09:30:19.630Z",
                "ended_at": "2026-10-12T09:30:30.118Z",
            },
            {
                "path": "filings.review_filings/step_3/item_1/step_2",
                "pipe_code": "condense_filing",
                "pipe_ref": "filings.condense_filing",
                "pipe_type": "PipeLLM",
                "status": "succeeded",
                "started_at": "2026-10-12T09:30:30.140Z",
                "ended_at": "2026-10-12T09:30:41.010Z",
            },
            {
                "path": "filings.review_filings/step_3/item_2",
                "pipe_code": "summarize_filing",
                "pipe_ref": "filings.summarize_filing",
                "pipe_type": "PipeSequence",
                "status": "running",
                "started_at": "2026-10-12T09:30:19.640Z",
                "ended_at": None,
                "step_count": 2,
            },
            {
                "path": "filings.review_filings/step_3/item_2/step_1",
                "pipe_code": "read_filing",
                "pipe_ref": "filings.read_filing",
                "pipe_type": "PipeLLM",
                "status": "succeeded",
                "started_at": "2026-10-12T09:30:19.655Z",
                "ended_at": "2026-10-12T09:30:31.902Z",
            },
            {
                "path": "filings.review_filings/step_3/item_2/step_2",
                "pipe_code": "condense_filing",
                "pipe_ref": "filings.condense_filing",
                "pipe_type": "PipeLLM",
                "status": "running",
                "started_at": "2026-10-12T09:30:31.930Z",
                "ended_at": None,
                "attempts": 2,
                "last_failure": {"problem": RETRIED_PROBLEM, "at": "2026-10-12T09:30:52.317Z"},
            },
            {
                "path": "filings.review_filings/step_3/item_3",
                "pipe_code": "summarize_filing",
                "pipe_ref": "filings.summarize_filing",
                "pipe_type": "PipeSequence",
                "status": "running",
                "started_at": "2026-10-12T09:30:19.702Z",
                "ended_at": None,
                "step_count": 2,
                "degradation": STUCK,
            },
            {
                "path": "filings.review_filings/step_3/item_3/step_1",
                "pipe_code": "read_filing",
                "pipe_ref": "filings.read_filing",
                "pipe_type": "PipeLLM",
                "status": "running",
                "started_at": "2026-10-12T09:30:19.720Z",
                "ended_at": None,
            },
        ],
    }
    # What a pending run answers: no invocation, and the summary the contract words for it.
    PENDING: ClassVar[dict[str, Any]] = {
        "pipeline_run_id": "run-1",
        "mode": "live",
        "status": "pending",
        "version": 0,
        "assembled_at": "2026-10-12T09:29:58.004Z",
        "summary": "Waiting to start",
        "invocations": [],
    }


class BrandingBodies:
    """An organization's branding and the branding write's refusals, as the platform serializes them.

    `BRANDED` and `UNBRANDED` are its `BrandingResponse`, which both branding routes answer; the refusals
    are its problem documents, the logo ones carrying one `errors[]` entry per broken rule.
    """

    ORG_ID: ClassVar[str] = "0f6c2a4e-org"
    #: What a write sends to set a new logo: a standalone upload of the organization.
    SQUARE_UPLOAD_URI: ClassVar[str] = f"pipelex-storage://{ORG_ID}/assets/7d1e.png"
    WIDE_UPLOAD_URI: ClassVar[str] = f"pipelex-storage://{ORG_ID}/assets/9a3c.svg"

    #: What the answer names: the platform's own copy of an accepted logo, under `branding/`.
    SQUARE_LOGO_URI: ClassVar[str] = f"pipelex-storage://{ORG_ID}/branding/3f9a1c2e-5b7d-4e8f-9a0b-1c2d3e4f5a6b.png"
    WIDE_LOGO_URI: ClassVar[str] = f"pipelex-storage://{ORG_ID}/branding/8c7b6a5d-4e3f-4a1b-9c8d-7e6f5a4b3c2d.svg"
    DARK_SQUARE_LOGO_URI: ClassVar[str] = f"pipelex-storage://{ORG_ID}/branding/5e4d3c2b-1a09-4f8e-8d7c-6b5a49382716.png"

    #: A branding copy that no kit of the organization names any more, which may be erased already, so a write that
    #: attaches it is refused as `logo_not_found`.
    STRAY_BRANDING_URI: ClassVar[str] = f"pipelex-storage://{ORG_ID}/branding/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.svg"

    #: A run's file, which is neither an upload nor a kit's logo, so a write may not attach it as a logo.
    RUN_FILE_URI: ClassVar[str] = f"pipelex-storage://{ORG_ID}/runs/run_7d1f/outputs/logo.png"

    SQUARE_LOGO: ClassVar[dict[str, Any]] = {
        "uri": SQUARE_LOGO_URI,
        "sha256": "9b2f6d0c1e4a7b3c5d8e9f0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e",
        "content_type": "image/png",
        "width": 512.0,
        "height": 512.0,
    }

    #: The square logo's dark-mode variant.
    DARK_SQUARE_LOGO: ClassVar[dict[str, Any]] = {
        "uri": DARK_SQUARE_LOGO_URI,
        "sha256": "4e5f60718293a4b5c6d7e8f90a1b2c3d4e9b2f6d0c1e4a7b3c5d8e9f0a1b2c3d",
        "content_type": "image/png",
        "width": 512.0,
        "height": 512.0,
    }

    #: A design system, a DTCG token document, cut down to a colour and the preset it started from.
    DESIGN_SYSTEM: ClassVar[dict[str, Any]] = {
        "color": {"$type": "color", "primary": {"$value": {"colorSpace": "srgb", "components": [0.08, 0.13, 0.24]}}},
        "$extensions": {"com.pipelex.preset": {"id": "corporate"}},
    }

    #: An SVG's size is its viewBox's, which may be fractional.
    WIDE_SVG_LOGO: ClassVar[dict[str, Any]] = {
        "uri": WIDE_LOGO_URI,
        "sha256": "0d1c2b3a49586776a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f00f1e",
        "content_type": "image/svg+xml",
        "width": 240.5,
        "height": 64.25,
    }

    #: A branded team: a square logo with its dark variant, a partial light set, a partial dark set, a preset,
    #: a shell, a typeface and a design system.
    BRANDED: ClassVar[dict[str, Any]] = {
        "org_id": ORG_ID,
        "kit_id": "kit_6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b",
        "kit_name": "Acme Corp",
        "revision": "5d0c9a7e-3b1f-4c2a-9e8d-7f6a5b4c3d2e",
        "org_name": "Acme Corp",
        "colors": {"action": "#14213d", "accent": "#fca311", "header": None},
        "dark_colors": {"action": None, "accent": None, "header": "#e5e5e5"},
        "square_logo": SQUARE_LOGO,
        "wide_logo": None,
        "dark_square_logo": DARK_SQUARE_LOGO,
        "dark_wide_logo": None,
        "preset": "corporate",
        "shell": "masthead",
        "typeface": "source-sans-3",
        "design_system": DESIGN_SYSTEM,
        "white_label": False,
    }

    #: A personal workspace, or a team that set nothing, a branding written before the kit's newer fields
    #: existed included: every colour, logo and choice `None`, and no design system.
    UNBRANDED: ClassVar[dict[str, Any]] = {
        "org_id": ORG_ID,
        "kit_id": None,
        "kit_name": None,
        "revision": None,
        "org_name": "Ada's workspace",
        "colors": {"action": None, "accent": None, "header": None},
        "dark_colors": {"action": None, "accent": None, "header": None},
        "square_logo": None,
        "wide_logo": None,
        "dark_square_logo": None,
        "dark_wide_logo": None,
        "preset": None,
        "shell": None,
        "typeface": None,
        "design_system": None,
        "white_label": False,
    }

    #: `UNBRANDED` as a platform that predates several kits, the dark logos, the choices, the design system and the
    #: entitlement answers it.
    BEFORE_CHOICES: ClassVar[dict[str, Any]] = {
        key: value
        for key, value in UNBRANDED.items()
        if key
        not in {"kit_id", "kit_name", "revision", "dark_square_logo", "dark_wide_logo", "preset", "shell", "typeface", "design_system", "white_label"}
    }

    #: Logos refused for several broken rules, across both slots: one `422 request.unsupported` naming the first
    #: rule's slot and reason, with one item per broken rule. Every `detail` is the code's sentence: the measured
    #: sentences go to the platform's logs, never to the caller.
    LOGOS_REFUSED: ClassVar[dict[str, Any]] = {
        "type": "https://mthds.ai/errors/request.unsupported",
        "title": "The request uses a form this runtime does not accept",
        "status": 422,
        "code": "request.unsupported",
        "detail": "This runtime does not accept the form the request's field 'square_logo' uses (reason: logo_too_small).",
        "domain": "input",
        "retry": "no",
        "next_step": {"kind": "change_input", "detail": "Change the branding and send it again."},
        "request_id": "a9a249b93c024bf08ac9a5fd0704ea92",
        "params": {"field": "square_logo", "reason": "logo_too_small"},
        "location": {"field": "square_logo"},
        "errors": [
            {
                "code": "request.unsupported",
                "detail": "This runtime does not accept the form the request's field 'square_logo' uses (reason: logo_too_small).",
                "params": {"field": "square_logo", "reason": "logo_too_small"},
                "location": {"field": "square_logo"},
            },
            {
                "code": "request.unsupported",
                "detail": "This runtime does not accept the form the request's field 'dark_wide_logo' uses (reason: logo_too_short).",
                "params": {"field": "dark_wide_logo", "reason": "logo_too_short"},
                "location": {"field": "dark_wide_logo"},
            },
        ],
    }

    #: A colour that is not `#rrggbb` and a preset of the wrong shape, refused by the body's validation: the problem
    #: names the first field, and each refused field has its item in `errors`, a colour named by its dotted key.
    FIELDS_REFUSED: ClassVar[dict[str, Any]] = {
        "type": "https://mthds.ai/errors/request.invalid",
        "title": "The request is invalid",
        "status": 422,
        "code": "request.invalid",
        "detail": "Request body failed validation. See `errors` for the per-field breakdown.",
        "domain": "input",
        "retry": "no",
        "next_step": {"kind": "change_input", "detail": "Change the branding and send it again."},
        "params": {"field": "dark_colors.header"},
        "location": {"field": "dark_colors.header"},
        "errors": [
            {"code": "request.invalid", "detail": "String should match pattern '^#[0-9a-fA-F]{6}$'", "location": {"field": "dark_colors.header"}},
            {"code": "request.invalid", "detail": "String should match pattern '^[a-z0-9-]{1,32}$'", "location": {"field": "preset"}},
        ],
    }


class WebhookData:
    """A run's caller webhooks, as the caller registers them and the hosted delivery log and secret routes answer.

    `@pipelex/sdk`'s `tests/webhook-routes.test.ts` answers its client with the same bodies.
    """

    RUN_ID: ClassVar[str] = "84bbc909-cde4-4b99-a9ad-d09d3b1241a5"
    DELIVERY_ID: ClassVar[str] = "whd_5d0c2a7e91f34b6c8a1e0d7f3b9c4e21"
    KEY: ClassVar[str] = "5f0c6a52-2d3e-4c8b-9a51-7e1f0b6c2d44"
    URLS: ClassVar[list[str]] = ["https://hooks.example.com/pipelex?token=abc", "https://backup.example.com/runs"]
    REDACTED: ClassVar[list[str]] = ["https://hooks.example.com/***", "https://backup.example.com/***"]
    ACK: ClassVar[dict[str, Any]] = {"pipeline_run_id": RUN_ID, "state": "STARTED", "created_at": "t0"}
    EXECUTE_BODY: ClassVar[dict[str, Any]] = {
        "pipeline_run_id": RUN_ID,
        "main_stuff_name": "result",
        "pipe_output": {
            "working_memory": {
                "root": {"result": {"concept": "native.Text", "content": {"text": "hello"}}},
                "aliases": {"main_stuff": "result"},
            },
            "pipeline_run_id": RUN_ID,
        },
    }
    DELIVERY: ClassVar[dict[str, Any]] = {
        "delivery_id": DELIVERY_ID,
        "pipeline_run_id": RUN_ID,
        "url_index": 0,
        "url": "https://hooks.example.com/***",
        "state": "failed",
        "event_type": "run.finished",
        "created_at": "2026-10-30T09:15:05.002Z",
        "attempts": [
            {"attempt": 1, "attempted_at": "2026-10-30T09:15:05.120Z", "status_code": 503, "failure": None, "duration_ms": 214},
            {"attempt": 2, "attempted_at": "2026-10-30T09:15:35.401Z", "status_code": None, "failure": "timeout", "duration_ms": 15000},
        ],
    }
    EVENT: ClassVar[dict[str, Any]] = {
        "type": "run.finished",
        "timestamp": "2026-10-30T09:15:04.512Z",
        "attempt": 2,
        "data": {"pipeline_run_id": RUN_ID, "status": "COMPLETED", "error": None},
    }
    SECRET: ClassVar[dict[str, Any]] = {
        "secret": "whsec_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
        "created_at": "2026-10-01T08:00:00Z",
        "rotated_at": None,
        "previous_secret_expires_at": None,
    }
    ROTATED: ClassVar[dict[str, Any]] = {
        "secret": "whsec_ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8=",
        "created_at": "2026-10-01T08:00:00Z",
        "rotated_at": "2026-10-30T10:00:00Z",
        "previous_secret_expires_at": "2026-10-31T10:00:00Z",
    }
    # Values of `callback_urls` refused before anything is sent, each with the reason its problem names.
    REFUSED_URLS: ClassVar[list[tuple[str, object, str]]] = [
        ("a string", "https://hooks.example.com/pipelex", "not_a_list"),
        ("a dict", {"url": "https://hooks.example.com/pipelex"}, "not_a_list"),
        ("bytes", b"https://hooks.example.com/pipelex", "not_a_list"),
        ("a set", {"https://hooks.example.com/pipelex"}, "not_a_list"),
        ("a list holding a number", ["https://hooks.example.com/pipelex", 42], "not_a_string"),
        ("a list holding None", [None], "not_a_string"),
    ]


class BrandingKitBodies:
    """An organization's branding kits, as the platform serializes them.

    `DEFAULT_KIT` and `EVENT_KIT` are its `BrandingKitResponse`, which every kit route answers; `summary_of` turns
    one into the entry `BrandingKitListResponse` lists, the kit without its design system and the organization's
    fields; `DELETION` is its `DeleteBrandingKitResponse`.
    """

    ORG_ID: ClassVar[str] = BrandingBodies.ORG_ID
    METHOD_ID: ClassVar[str] = "mt_3f2c9a"
    DEFAULT_KIT_ID: ClassVar[str] = "kit_6a1e2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b"
    EVENT_KIT_ID: ClassVar[str] = "kit_9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d"
    #: A workspace and a project whose kits a read may name.
    WORKSPACE_ID: ClassVar[str] = "ws_3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f"
    PROJECT_ID: ClassVar[str] = "prj_5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b"
    #: The new kit's own copy of a logo it was created with from another kit.
    COPIED_LOGO_URI: ClassVar[str] = f"pipelex-storage://{ORG_ID}/branding/0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d.png"

    DEFAULT_KIT: ClassVar[dict[str, Any]] = {
        "org_id": ORG_ID,
        "org_name": "Acme Corp",
        "kit_id": DEFAULT_KIT_ID,
        "kit_name": "Acme Corp",
        "revision": "5d0c9a7e-3b1f-4c2a-9e8d-7f6a5b4c3d2e",
        "is_default": True,
        "colors": {"action": "#14213d", "accent": "#fca311", "header": None},
        "dark_colors": {"action": None, "accent": None, "header": "#e5e5e5"},
        "square_logo": BrandingBodies.SQUARE_LOGO,
        "wide_logo": None,
        "dark_square_logo": None,
        "dark_wide_logo": None,
        "preset": "corporate",
        "shell": "masthead",
        "typeface": None,
        "design_system": {"color": {"$type": "color"}},
        "white_label": False,
        "created_at": "2026-11-29T09:12:03.000000+00:00",
        "updated_at": "2026-11-29T09:40:11.000000+00:00",
    }

    #: A second kit, not the default, with nothing set but its name.
    EVENT_KIT: ClassVar[dict[str, Any]] = {
        **DEFAULT_KIT,
        "kit_id": EVENT_KIT_ID,
        "kit_name": "Summit 2027",
        "revision": "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
        "is_default": False,
        "colors": {"action": None, "accent": None, "header": None},
        "dark_colors": {"action": None, "accent": None, "header": None},
        "square_logo": None,
        "preset": None,
        "shell": None,
        "design_system": None,
        "created_at": "2026-11-29T10:02:44.000000+00:00",
        "updated_at": "2026-11-29T10:02:44.000000+00:00",
    }

    @staticmethod
    def summary_of(kit: dict[str, Any]) -> dict[str, Any]:
        """`kit` as the list answers it: no design system, none of the organization's fields, and `name` for its name."""
        summary = {key: value for key, value in kit.items() if key not in {"org_id", "org_name", "kit_name", "design_system", "white_label"}}
        summary["name"] = kit["kit_name"]
        return summary

    DELETION: ClassVar[dict[str, Any]] = {
        "org_id": ORG_ID,
        "deleted_kit_id": EVENT_KIT_ID,
        "default_kit_id": DEFAULT_KIT_ID,
        "moved_method_ids": [METHOD_ID],
    }


class DocumentTemplateBodies:
    """A branding kit's document templates, as the platform serializes them.

    `LETTERHEAD` and `REPORT` are its `DocumentTemplateResponse`, which every template route answers about one
    template; `LIST` is its `DocumentTemplateListResponse` and `DELETION` its `DeleteDocumentTemplateResponse`.
    """

    ORG_ID: ClassVar[str] = BrandingBodies.ORG_ID
    DEFAULT_KIT_ID: ClassVar[str] = BrandingKitBodies.DEFAULT_KIT_ID
    EVENT_KIT_ID: ClassVar[str] = BrandingKitBodies.EVENT_KIT_ID
    #: A workspace and a project whose kits the list may be read among.
    WORKSPACE_ID: ClassVar[str] = BrandingKitBodies.WORKSPACE_ID
    PROJECT_ID: ClassVar[str] = BrandingKitBodies.PROJECT_ID
    LETTERHEAD_ID: ClassVar[str] = "doctpl_1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f"
    REPORT_ID: ClassVar[str] = "doctpl_7a8b9c0d-1e2f-4a3b-9c4d-5e6f7a8b9c0d"
    #: An upload of the organization, which an addition names as its file.
    UPLOAD_URI: ClassVar[str] = f"pipelex-storage://{ORG_ID}/assets/5d6e7f80-letterhead.docx"

    #: A Word letterhead on the default kit.
    LETTERHEAD: ClassVar[dict[str, Any]] = {
        "template_id": LETTERHEAD_ID,
        "kit_id": DEFAULT_KIT_ID,
        "role": "letterhead",
        "format": "docx",
        "filename": "Acme letterhead.docx",
        "uri": f"pipelex-storage://{ORG_ID}/branding/2b3c4d5e-6f70-4a8b-9c0d-1e2f3a4b5c6d.docx",
        "sha256": "4e5f60718293a4b5c6d7e8f90a1b2c3d4e9b2f6d0c1e4a7b3c5d8e9f0a1b2c3d",
        "content_type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "size": 48213,
        "created_at": "2026-11-29T09:12:03.000000+00:00",
        "updated_at": "2026-11-29T09:12:03.000000+00:00",
    }

    #: An HTML report on the same kit, named after its role since no name was given.
    REPORT: ClassVar[dict[str, Any]] = {
        **LETTERHEAD,
        "template_id": REPORT_ID,
        "role": "report",
        "format": "html",
        "filename": "report.html",
        "uri": f"pipelex-storage://{ORG_ID}/branding/8c9d0e1f-2a3b-4c4d-8e5f-6a7b8c9d0e1f.html",
        "content_type": "text/html",
        "size": 3120,
        "created_at": "2026-11-29T09:40:11.000000+00:00",
        "updated_at": "2026-11-29T09:40:11.000000+00:00",
    }

    LIST: ClassVar[dict[str, Any]] = {"org_id": ORG_ID, "kit_id": DEFAULT_KIT_ID, "templates": [LETTERHEAD, REPORT]}

    DELETION: ClassVar[dict[str, Any]] = {"org_id": ORG_ID, "kit_id": DEFAULT_KIT_ID, "deleted_template_id": REPORT_ID}


class MethodFixedInputBodies:
    """An app's fixed inputs, as the platform serializes them (`MethodFixedInputs`, every fixed-inputs route's answer).

    `@pipelex/sdk`'s `tests/method-fixed-inputs.test.ts` answers its client with the same documents.
    """

    METHOD_ID: ClassVar[str] = "mt_contracts01"

    #: A stored file fixed as a reference input.
    PLAYBOOK: ClassVar[dict[str, Any]] = {
        "value": {
            "concept": "legal.NegotiationPlaybook",
            "content": {"url": "pipelex-storage://org_1/assets/3f9a.pdf", "filename": "Acme playbook.pdf"},
        },
        "fixed_by_user_id": "user_1",
        "fixed_at": "2026-11-29T10:00:00.000000Z",
    }

    #: A text fixed as a setting input.
    LANGUAGE: ClassVar[dict[str, Any]] = {
        "value": {"concept": "Text", "content": "fr"},
        "fixed_by_user_id": "user_1",
        "fixed_at": "2026-11-29T10:02:11.000000Z",
    }

    #: The map with both inputs fixed.
    MAP: ClassVar[dict[str, Any]] = {
        "method_id": METHOD_ID,
        "fixed": {"playbook": PLAYBOOK, "language": LANGUAGE},
        "updated_at": "2026-11-29T10:02:11.000000Z",
    }

    #: The map of a method nobody ever fixed anything on.
    EMPTY_MAP: ClassVar[dict[str, Any]] = {"method_id": METHOD_ID, "fixed": {}, "updated_at": None}


class DesignExportBodies:
    """The platform's answers to `GET /v1/methods/{method_id}/app/design-export`, one per status, and the document of schema version 1."""

    METHOD_ID: ClassVar[str] = "mt_3f2c9a"
    APP_ID: ClassVar[str] = "app_7d1e4b"

    DOCUMENT: ClassVar[dict[str, Any]] = {
        "schema_version": 1,
        "brand_name": "Newsroom",
        "shell": {
            "id": "masthead",
            "compose": {
                "tag": "div",
                "attrs": {"data-app-shell": "masthead"},
                "class_name": "flex flex-1 flex-col bg-canvas",
                "children": [
                    {
                        "tag": "div",
                        "attrs": {"data-shell-band": True},
                        "class_name": "bg-shell-band text-on-shell-band",
                        "children": [
                            {"slot": "header"},
                            {"tag": "h1", "attrs": {}, "class_name": "shell-display", "children": [{"slot": "title"}]},
                        ],
                    },
                    {"slot": "content"},
                ],
            },
            "run": {
                "tag": "div",
                "attrs": {"data-app-shell": "masthead"},
                "class_name": "flex flex-1 flex-col bg-canvas",
                "children": [None, {"slot": "content"}],
            },
            "composer": {
                "tag": "div",
                "attrs": {"data-shell-card": True},
                "class_name": "rounded-panel style-panel",
                "children": [{"slot": "composer"}],
            },
        },
        "stylesheet": "html[data-design] { --canvas: #ffffff; }",
        "fonts": ["https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;700&display=swap"],
        "logos": {
            "light": {
                "uri": "pipelex-storage://org_1/ws_1/pj_1/design-exports/app_7d1e4b/logo.svg",
                "sha256": "6f9d41a64d803298f385e057126dc0ae0876537dfe6c87ea640a5b24f6e5a305",
                "content_type": "image/svg+xml",
                "width": 200.5,
                "height": 48.0,
            },
            "dark": None,
            "tile_in_dark": True,
        },
        "layouts": {
            "composer": {"root": "form", "elements": {"form": {"type": "Composer", "props": {"headline": "Write"}, "children": []}}},
            "result": None,
        },
    }

    AVAILABLE: ClassVar[dict[str, Any]] = {
        "method_id": METHOD_ID,
        "status": "available",
        "app_id": APP_ID,
        "method_version": 4,
        "published_at": "2026-12-20T09:12:03.000000+00:00",
        "design_export": DOCUMENT,
    }
    NO_APP: ClassVar[dict[str, Any]] = {
        "method_id": METHOD_ID,
        "status": "no_app",
        "app_id": None,
        "method_version": None,
        "published_at": None,
        "design_export": None,
    }
    NOT_EXPORTED: ClassVar[dict[str, Any]] = {**NO_APP, "status": "not_exported", "app_id": APP_ID}
