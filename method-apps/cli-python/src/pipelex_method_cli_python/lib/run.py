"""The run's lifecycle: one function per mode, over one client, and what a finished run prints.

The counterpart of the web app template's `useRun` hook. Every run is durable, and the mode is the
person's choice, made with the command's flags (`lib/app.py`'s `RunMode`):

- **attended**, the default: `start`, the run id on stderr at once, then `wait_for_result` with a
  one-line status on stderr fed by `on_poll`, for as long as the run takes. Ctrl-C leaves the run
  going on the server, prints the `--resume` command that reattaches to it, and the command exits
  with code 130. Losing the API mid-wait prints the same command before the error.
- **`--detach`**: `start`, the run id alone on stdout, and the command exits 0.
- **`--resume <run-id>`**: `wait_for_result` on a run started earlier, then the result printed
  exactly as an attended run prints it.

The command has no blocking mode: the hosted API refuses the blocking `execute`, and a run held in
one request could neither be detached nor resumed. A durable start against a deployment that cannot
hold runs, such as a bare runner with no run store, is therefore an error that says so, and the
SDK's `start_and_wait`, which falls back to the blocking `execute` on such a runner, is deliberately
not used here: the fallback would make `--detach` and `--resume` quietly inapplicable.

A new run whose method declares a file input anywhere in its input form first goes through the
SDK's `prepare_inputs`, which uploads each local path the options or the inputs file gave and
rewrites it to the `pipelex-storage://` reference the run reads; a URL passes through. A finished
run's result is checked against the generated model before it is printed (`lib/narrow.py`), and an
optional output the method left absent is printed as `null`, with a line on stderr saying why.

The SDK is async only, so these are coroutines and the command makes one `asyncio.run` call at its
root (`cli.py`). Every function takes the client it runs on, opened once by `execute_plan` through
`lib/client.py`, which is where a test replaces it.
"""

import asyncio
import json
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from mthds.protocol.exceptions import PipelineRequestError
from pipelex_sdk.artifact_models import DownloadArtifactsResult
from pipelex_sdk.client import PipelexAPIClient
from pipelex_sdk.errors import ApiResponseError, ApiUnreachableError, RunTimeoutError
from pipelex_sdk.runs import PollInfo, RunResults, WaitForResultOptions
from pydantic import ValidationError
from rich.console import Console
from rich.markup import escape
from rich.text import Text

from pipelex_method_cli_python.lib import client as api
from pipelex_method_cli_python.lib.app import AppError, RunMode
from pipelex_method_cli_python.lib.artifacts import EarlierDownload, download_produced_files, print_downloads
from pipelex_method_cli_python.lib.binding import MethodBinding
from pipelex_method_cli_python.lib.errors import present_error, print_error, resume_command
from pipelex_method_cli_python.lib.inputs import declares_files
from pipelex_method_cli_python.lib.narrow import NarrowedOutput, OutputValidationError, narrow_output
from pipelex_method_cli_python.lib.output import OutputShapeError, print_payload, print_run_id
from pipelex_method_cli_python.lib.usage import print_cost_report

#: What saving a run's files can raise besides the SDK's own errors and the CLI's: an `OSError` from
#: the filesystem, such as a working directory removed before `--out` is resolved or an `--out` the
#: command may not write; the `RuntimeError` Python 3.11 and 3.12 raise when `--out` is a symbolic link
#: loop; and a malformed answer from the route that resolves the files' links, as JSON or as its
#: model. `deliver` words each of them as an `AppError`. A request that got no answer, or a body
#: httpx cannot decode, is the SDK's own `ApiUnreachableError`, and a file that would not come down
#: is an item of the download's verdict, so neither is listed here.
UNWORDED_DOWNLOAD_FAILURES = (OSError, RuntimeError, json.JSONDecodeError, ValidationError)


@dataclass(frozen=True)
class RunPlan:
    """What one invocation does, read from the command line by `cli.py` and checked there."""

    mode: RunMode
    #: The inputs a new run sends; empty for a resumed run, which already has its own.
    inputs: dict[str, Any] = field(default_factory=dict[str, Any])
    #: The run a `--resume` reattaches to; `None` in every other mode.
    resume_run_id: str | None = None
    #: Whether the run's produced files are downloaded, which `--no-download` turns off.
    download: bool = True
    #: Where they go, from `--out`; `None` for `outputs/<run-id>/`.
    out_dir: Path | None = None


async def execute_plan(plan: RunPlan, *, binding: MethodBinding, stderr: Console) -> int:
    """Run the plan over one client and return the command's exit code.

    Raises:
        PipelineRequestError: An SDK error, which the command's boundary presents.
        AppError: A failure the CLI detected itself, which the boundary presents the same way.
    """
    async with api.make_client() as client:
        inputs = plan.inputs
        if plan.mode is not RunMode.RESUME:
            inputs = await prepare_run_inputs(client, binding=binding, inputs=inputs, stderr=stderr)
        match plan.mode:
            case RunMode.DETACH:
                run_id = await start_run(client, binding=binding, inputs=inputs, stderr=stderr)
                print_run_id(run_id)
                stderr.print(f"Run {escape(run_id)} started. Collect its result with: [bold]{escape(resume_command(run_id))}[/bold]")
                return 0
            case RunMode.RESUME:
                if plan.resume_run_id is None:
                    msg = "A resumed run needs the id of the run to resume."
                    raise ValueError(msg)
                results = await attend_run(client, run_id=plan.resume_run_id, stderr=stderr)
            case RunMode.ATTENDED:
                run_id = await start_run(client, binding=binding, inputs=inputs, stderr=stderr)
                stderr.print(f"Run started: [bold]{escape(run_id)}[/bold]")
                results = await attend_run(client, run_id=run_id, stderr=stderr)
        return await deliver(client, results, plan=plan, binding=binding, stderr=stderr)


async def prepare_run_inputs(client: PipelexAPIClient, *, binding: MethodBinding, inputs: dict[str, Any], stderr: Console) -> dict[str, Any]:
    """Upload the local files a new run's inputs name, when its method declares a file input anywhere.

    The SDK's `prepare_inputs` asks the API for the pipe's signature, walks the inputs by each
    input's declared kind, uploads every local path at a file position and rewrites it to the
    `pipelex-storage://` reference the run reads; a URL and a reference already uploaded pass through.
    A method with no file input skips the request altogether.

    Raises:
        InputPreparationError: A file cannot be read or uploaded, raised before any run starts.
    """
    if not inputs or not declares_files(binding.contracts.input_form):
        return inputs
    with stderr.status("Preparing the input files…"):
        prepared = await client.prepare_inputs(pipe_ref=binding.pipe_ref, inputs=inputs, **binding.source.kwargs())
    for upload in prepared.uploads:
        stderr.print(f"Uploaded {escape(upload.filename)} as {escape(upload.uri)}")
    return prepared.inputs


async def start_run(client: PipelexAPIClient, *, binding: MethodBinding, inputs: dict[str, Any], stderr: Console) -> str:
    """Start a durable run of the bound pipe and return its id.

    A Ctrl-C while the start request is in flight is the one moment with no id to resume from: the
    request may or may not have reached the server, which this says rather than guessing.
    """
    try:
        started = await client.start(pipe_code=binding.pipe_ref, inputs=inputs, **binding.source.kwargs())
    except asyncio.CancelledError:
        stderr.print(
            "\nInterrupted before the API answered with a run id. A run may or may not have started on the server, "
            "and without its id it cannot be resumed."
        )
        raise
    return started.pipeline_run_id


async def attend_run(client: PipelexAPIClient, *, run_id: str, stderr: Console) -> RunResults:
    """Wait here for a durable run's result, with a one-line status on stderr, for as long as the run takes.

    The SDK's `wait_for_result` gives up after its `timeout_seconds`, twenty minutes by default, and
    takes no `None` for no limit, so a `RunTimeoutError` starts the next wait at once: the run is
    still going on the server, and the command promised to wait here. The status line counts the
    time and the polls from the first wait, since each wait counts its own from zero.

    Cancelling the wait, which is what Ctrl-C does under `asyncio.run`, is the way out: it leaves the
    run going on the server, prints the command that reattaches to it and lets the cancellation
    through, which the command's boundary turns into exit code 130. Losing the API mid-wait, a failure
    whose problem says that the same read can succeed again (its `retry` is `yes`: the API out of
    reach, a fault of the service, a rate limit), says the same before the boundary presents the
    error, since the run may well still be going; a refusal such as a `404` for an unknown id says
    nothing of the kind. The SDK's wait honours a `Retry-After` the status read answers with, so no
    pause is added here.
    """
    short_id = escape(run_id[:8])
    started_at = time.monotonic()
    polls = 0
    with stderr.status(f"Run {short_id}… in progress") as status:

        def on_poll(info: PollInfo) -> None:
            nonlocal polls
            del info  # its count and its time start again with each wait
            polls += 1
            status.update(f"Run {short_id}… in progress, {time.monotonic() - started_at:.0f}s, poll #{polls}")

        try:
            while True:
                try:
                    return await client.wait_for_result(run_id, options=WaitForResultOptions(on_poll=on_poll))
                except RunTimeoutError:
                    continue
        except asyncio.CancelledError:
            stderr.print(f"\nInterrupted. The run is still going on the server; resume it with: [bold]{escape(resume_command(run_id))}[/bold]")
            raise
        except (ApiUnreachableError, ApiResponseError) as exc:
            if not _is_transient(exc):
                raise
            stderr.print(
                f"\nLost contact with the API while waiting. The run may still be going on the server; "
                f"resume it with: [bold]{escape(resume_command(run_id))}[/bold]"
            )
            raise


def _is_transient(exc: PipelineRequestError) -> bool:
    """Whether a poll's failure says nothing about the run: its problem says that sending the same read again can succeed."""
    return exc.problem.is_retryable


async def deliver(
    client: PipelexAPIClient,
    results: RunResults,
    *,
    plan: RunPlan,
    binding: MethodBinding,
    stderr: Console,
) -> int:
    """Print a finished run's result on stdout, then its files and its cost on stderr; return the exit code.

    The result is printed first, so a failure to bring a file down never costs the reader the result
    the run was paid for, and the cost report follows whatever happened after the run, an error
    raised on the way included. A result in a shape the binding does not declare, or one the output
    model refuses, is not printed, but the run's files still come down, since they are paid for and
    their links expire, and the error is raised once the cost report is out. An optional output the
    method left absent is printed as `null`, and a line on stderr says so. A list with gaps is printed
    whole, each gap in its item's place, and a line on stderr says how many items are missing. A file that did not come
    down makes the exit code 1, since the command did not do all it was asked, and so does a default
    directory an earlier download left short; the hint says how to fetch the files again where that
    is possible, and whether the result above is complete, and a Ctrl-C while they come down says it
    too before the cancellation goes through. A download that raises after the model refused the
    result is printed here, and the refusal is raised all the same: it is what says the result was
    not printed, which a failure to save the files must never hide. A download failure that neither
    the SDK nor the CLI words, one of `UNWORDED_DOWNLOAD_FAILURES`, is worded here as an `AppError`
    whatever the result was, so that it reaches the boundary as an error and never as a traceback.
    """
    exit_code = 0
    shape_error: OutputShapeError | OutputValidationError | None = None
    try:
        try:
            narrowed = narrow_output(
                results,
                output_model=binding.output_model,
                output_is_list=binding.output_is_list,
                output_optional=binding.contracts.io.output.optional,
                output_optional_items=binding.contracts.io.output.optional_items,
                resume_hint=resume_command(results.pipeline_run_id),
            )
        except (OutputShapeError, OutputValidationError) as exc:
            shape_error = exc
        else:
            print_payload(narrowed.payload)
            if narrowed.absent:
                stderr.print(absence_note(narrowed))
            if narrowed.missing_items:
                stderr.print(missing_items_note(narrowed))
        if plan.download:
            try:
                downloaded = await download_produced_files(client, results, out_dir=plan.out_dir)
            except asyncio.CancelledError:
                stderr.print(f"\nInterrupted while saving the run's files. {refetch_advice(results.pipeline_run_id)}")
                raise
            except (PipelineRequestError, AppError) as exc:
                if shape_error is None:
                    raise
                print_error(stderr, present_error(exc))
                # Raised without `from`, so the refusal keeps its own cause; the download's failure, printed above, is its context.
                raise shape_error
            except UNWORDED_DOWNLOAD_FAILURES as exc:
                # A failure neither the SDK nor the CLI words is worded here, so that it reaches the boundary as an
                # `AppError` and never as a traceback, and it must not hide the refusal either. Anything else is a
                # bug, and crashes loudly whatever the result was.
                said = "its result is complete above" if shape_error is None else "its result was not printed, for the reason below"
                # The hint is plain text, which `print_error` escapes: the advice's markup is dropped, never printed.
                advice = Text.from_markup(refetch_advice(results.pipeline_run_id)).plain
                failure = AppError(f"Saving the run's files failed: {type(exc).__name__}: {exc}", hint=f"The run succeeded and {said}. {advice}")
                if shape_error is None:
                    raise failure from exc
                print_error(stderr, present_error(failure))
                raise shape_error
            print_downloads(stderr, downloaded)
            if _incomplete(downloaded):
                said = "its result is complete above" if shape_error is None else "its result was not printed, for the reason below"
                stderr.print(f"[yellow]Hint:[/yellow] The run succeeded and {said}. {refetch_advice(results.pipeline_run_id)}")
                exit_code = 1
    finally:
        print_cost_report(stderr, results)
    if shape_error is not None:
        raise shape_error
    return exit_code


def absence_note(narrowed: NarrowedOutput) -> str:
    """What stderr says when the method left its optional output absent, as Rich markup."""
    reason = f" ({escape(narrowed.absence_reason)})" if narrowed.absence_reason else ""
    return f"The method produced no output this time{reason}. Its output is optional, so the result is null."


def missing_items_note(narrowed: NarrowedOutput) -> str:
    """What stderr says when a list the method declares `X?[]` has gaps, as Rich markup."""
    missing, first = len(narrowed.missing_items), narrowed.missing_items[0]
    because = f" ({escape(first.reason)})" if first.reason else ""
    return f"The result is missing {missing} of its {len(narrowed.payload)} items. First missing: item {first.position + 1}{because}."


def _incomplete(downloaded: DownloadArtifactsResult | EarlierDownload | None) -> bool:
    """Whether the run's files are known not to be all on disk."""
    if isinstance(downloaded, EarlierDownload):
        return not downloaded.complete
    return downloaded is not None and not downloaded.all_saved


def refetch_advice(run_id: str) -> str:
    """How to bring a finished run's files down again, as Rich markup.

    The run is read again with `--resume`, into a directory of its own: the SDK never overwrites a
    file, so fetching into the same directory would save the files that did come down a second time,
    beside themselves.
    """
    return f"Fetch its files again into an empty directory with [bold]{escape(resume_command(run_id))} --out DIR[/bold]."
