"""What the command prints: a finished run's result on stdout, and every failure on stderr.

A failure is worded by the command from the error's problem, never from an SDK message whose wording
is the SDK's own, wherever the problem carries what a person needs: its reason (`detail`), the faults it
lists (`errors`), the next step it advises and the request id support asks for. That keeps this command
and its JavaScript twin saying the same thing for the same answer, which is what the recorded case table
holds them to.

Where the problem does not carry the reason, the command prints the SDK's message as it is: a file that could
not be uploaded, whose message says what the upload route's status means for an upload, and a 2xx
answer the SDK could not read, which carries no problem document, so that its message alone names
what could not be read (`API POST /v1/start answered 202 with a body that is not JSON`). Both SDKs
word those messages alike, and the case table holds the ones both meet.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from mthds.protocol.absence import is_absence_document
from mthds.protocol.exceptions import PipelineRequestError

from pipelex_sdk.absence import absence_reason, list_entries, read_absence
from pipelex_sdk.artifact_models import STORED_TEXT_CONCEPTS_UNREADABLE
from pipelex_sdk.command.io import EXIT_FAILED, EXIT_USAGE, CommandError
from pipelex_sdk.command.json_text import to_json_text
from pipelex_sdk.errors import (
    ApiResponseError,
    ApiUnreachableError,
    InputPreparationError,
    InvalidInputValueError,
    InvalidLocalSourceError,
    MethodLoadError,
    RejectedAssetError,
    RunFailedError,
    StoredTextLoadError,
    UnsupportedUploadCapabilityError,
    UploadAuthenticationError,
    UploadTransportError,
)

if TYPE_CHECKING:
    from mthds.protocol.problem.models import Problem, ProblemItem

    from pipelex_sdk.command.io import CommandIO

#: The first line of a method that does not load, after `Error: `.
METHOD_DOES_NOT_LOAD_SENTENCE = "the method does not load."

#: What a file input takes, the hint under a value it cannot take.
_FILE_INPUT_FORMS = 'A file input takes a local path, an http(s) or pipelex-storage:// URL, a data: URL, or an object whose "url" is one of these.'

#: The line under a stored text that did not load, when the run's answer was printed in its place.
WIRE_OUTPUT_LINE = "The output above is the run's answer, each stored text still its reference."

#: What a stored text did not load for when the form that would say it is one cannot be read, and what to do about it.
UNREADABLE_FORM_REASON_LINE = "Reason: this version of pipelex-sdk could not read the form that says which values of the output are stored texts."
UPGRADE_NEXT_STEP_LINE = "Next step: upgrade pipelex-sdk, since the API may be newer than this version."


@dataclass(frozen=True)
class PresentedError:
    """A failure as the command prints it: its lines, and the exit code it ends with."""

    lines: list[str]
    exit_code: int


def present_error(exc: Exception) -> PresentedError:
    """Word any failure for stderr and choose its exit code."""
    if isinstance(exc, CommandError):
        return PresentedError(lines=[f"Error: {exc.message}", *exc.details], exit_code=exc.exit_code)
    if isinstance(exc, RunFailedError):
        # The run's own problem when it reports one, else the problem the API answered the read with.
        run_error = exc.run_error
        lines = [f"Error: run {exc.run_id} ended with status {exc.status}.", f"Reason: {_reason_of(run_error or exc.problem)}"]
        if run_error is not None:
            lines.extend(_next_step_lines(run_error))
        return PresentedError(lines=lines, exit_code=EXIT_FAILED)
    if isinstance(exc, StoredTextLoadError):
        return _present_stored_text_failure(exc)
    if isinstance(exc, InvalidLocalSourceError):
        # A file the inputs name that cannot be read is the inputs' fault, as an unreadable inputs
        # file is, so it is a usage error.
        return PresentedError(
            lines=[f"Error: {exc}", "A relative path in the inputs resolves against the current directory."],
            exit_code=EXIT_USAGE,
        )
    if isinstance(exc, InvalidInputValueError):
        # A value at a file input that is no file, such as a data: URL that does not decode or a
        # number, is the inputs' fault too.
        return PresentedError(
            lines=["Error: the inputs hold a value at a file input that cannot be read as a file.", f"Reason: {exc}", _FILE_INPUT_FORMS],
            exit_code=EXIT_USAGE,
        )
    if isinstance(exc, MethodLoadError):
        # The same lines whichever route said so: the input preparation here, the pipe I/O call of
        # `--inputs-template` and `script` in `source.py`.
        return PresentedError(
            lines=[f"Error: {METHOD_DOES_NOT_LOAD_SENTENCE}", *load_failure_lines(exc.problem.errors or [], exc.server_message)],
            exit_code=EXIT_FAILED,
        )
    if isinstance(exc, (RejectedAssetError, UploadAuthenticationError, UnsupportedUploadCapabilityError, UploadTransportError)):
        return _present_upload_failure(exc)
    if isinstance(exc, InputPreparationError) and isinstance(exc.__cause__, ApiResponseError):
        return _present_refusal(exc.__cause__)
    if isinstance(exc, ApiResponseError):
        return _present_refusal(exc)
    if isinstance(exc, ApiUnreachableError):
        return PresentedError(
            lines=[f"Error: could not reach the Pipelex API at {exc.api_url} ({exc.network_code or 'network error'})."],
            exit_code=EXIT_FAILED,
        )
    if isinstance(exc, PipelineRequestError):
        return PresentedError(lines=[f"Error: {exc}"], exit_code=EXIT_FAILED)
    return PresentedError(lines=[f"Error: unexpected failure, {type(exc).__name__}: {exc}"], exit_code=EXIT_FAILED)


def _present_stored_text_failure(exc: StoredTextLoadError) -> PresentedError:
    """A run that completed with a stored text in its output the command could not load: where the text sits in the
    output and why, its problem's reason and next step, and, when the error carried the run's answer, a line saying the
    output printed above is that answer. The run is over, so nothing says it may still be going.
    """
    lines = [f"Error: the run completed, but the stored text at {exc.path} in its output could not be loaded ({exc.reason})."]
    if exc.reason == STORED_TEXT_CONCEPTS_UNREADABLE:
        # The problem says the answer could not be read; the usual cause, an API newer than this package, says what to do.
        lines.extend([UNREADABLE_FORM_REASON_LINE, UPGRADE_NEXT_STEP_LINE])
    else:
        lines.extend([f"Reason: {_reason_of(exc.problem)}", *_next_step_lines(exc.problem)])
    if exc.wire_results is not None:
        lines.append(WIRE_OUTPUT_LINE)
    return PresentedError(lines=lines, exit_code=EXIT_FAILED)


def _present_upload_failure(
    exc: RejectedAssetError | UploadAuthenticationError | UnsupportedUploadCapabilityError | UploadTransportError,
) -> PresentedError:
    """A file the inputs name that could not be uploaded: which file, the status the upload route
    answered when it answered, and the SDK's own sentence, which says what the status means for an
    upload (a file past the size limit, a deployment without upload), followed by the next step and the
    request id of the API's answer when there is one.
    """
    cause = exc.__cause__ if isinstance(exc.__cause__, ApiResponseError) else None
    # A deployment without upload carries no status of its own: its 404 is the cause's.
    status = None if isinstance(exc, UnsupportedUploadCapabilityError) else exc.status
    if status is None and cause is not None:
        status = cause.status
    what = "an upload failed" if exc.filename is None else f'the upload of "{exc.filename}" failed'
    lines = [f"Error: {what}{'' if status is None else f' (status {status})'}.", f"Reason: {exc}"]
    if cause is not None:
        lines.extend(_next_step_lines(cause.problem))
    if cause is not None and cause.request_id:
        lines.append(f"Request id: {cause.request_id}")
    return PresentedError(lines=lines, exit_code=EXIT_FAILED)


def _present_refusal(exc: ApiResponseError) -> PresentedError:
    """An answer the API gave instead of a result: its status, its reason, the faults it lists, its next step
    and its request id.

    A 2xx status is an answer the SDK could not read, the one `ApiResponseError` it raises with a
    success status: its reason is the SDK's message, which names the route and what could not be
    read, since the answer is no problem document. A refusal's reason is its problem's `detail`, the
    API's own sentence when the answer was a problem document and the sentence of the code the SDK read
    from the status otherwise, and a problem whose `detail` is empty is said to give no reason.
    """
    lines: list[str]
    reason: str
    if 200 <= exc.status < 300:
        lines = [f"Error: the API's answer could not be read (status {exc.status})."]
        reason = str(exc)
    else:
        lines = [f"Error: the API refused the request (status {exc.status})."]
        reason = _reason_of(exc.problem)
    lines.append(f"Reason: {reason}")
    lines.extend(problem_item_line(item) for item in exc.problem.errors or [])
    lines.extend(_next_step_lines(exc.problem))
    if exc.request_id:
        lines.append(f"Request id: {exc.request_id}")
    return PresentedError(lines=lines, exit_code=EXIT_FAILED)


def _reason_of(problem: Problem) -> str:
    """A problem's reason: its `detail`, or a sentence saying it gives none."""
    return problem.detail or "the answer gives no reason"


def _next_step_lines(problem: Problem) -> list[str]:
    """The line of a problem's next step, or none when the step says nothing."""
    return [f"Next step: {problem.next_step.detail}"] if problem.next_step.detail else []


def load_failure_lines(items: list[ProblemItem], message: str | None) -> list[str]:
    """The lines under "the method does not load": one per problem item, as the SDK reads a failed load's
    `errors` (`pipelex_sdk.problem_items.read_problem_items`), and when there is none, the answer's own message.
    """
    lines = [problem_item_line(item) for item in items]
    return lines or [f"  - {message if message is not None else 'the answer gives no reason'}"]


def problem_item_line(item: ProblemItem) -> str:
    """One problem item, as an indented line naming the file it is in when its location names one."""
    file = item.location.file if item.location is not None else None
    prefix = f"{file}: " if file else ""
    return f"  - {prefix}{item.detail}"


def print_result(main_stuff: Any, io: CommandIO) -> None:
    """Print a finished run's main output on stdout, as the method produced it: indented JSON,
    unvalidated and unrepaired, a list included whichever shape it arrived in. An output the run left
    absent, a failure the method accepted included, prints `null`, and a line on stderr says why. A list
    with gaps is printed whole, each gap the absence document that says why its item is missing, and a line on
    stderr counts them and gives the reason of the first.
    """
    if main_stuff is None:
        io.write_stdout("null\n")
        io.write_stderr("The method produced no output, so the result is null.\n")
        return
    absence = read_absence(main_stuff)
    if absence is not None:
        io.write_stdout("null\n")
        name = absence.get("variable_name")
        named = f' "{name}"' if isinstance(name, str) else ""
        reason = absence_reason(absence)
        because = f" ({reason})" if reason else ""
        io.write_stderr(f"The method left its output{named} absent{because}, so the result is null.\n")
        return
    io.write_stdout(f"{to_json_text(main_stuff)}\n")
    _write_gaps(main_stuff, io)


def _write_gaps(main_stuff: Any, io: CommandIO) -> None:
    """Say on stderr how many items of a list result are missing, and why the first one is."""
    entries = list_entries(main_stuff) or []
    gaps = [(position, entry) for position, entry in enumerate(entries, start=1) if is_absence_document(entry)]
    if not gaps:
        return
    position, first = gaps[0]
    reason = absence_reason(first)
    because = f" ({reason})" if reason else ""
    io.write_stderr(f"The result is missing {len(gaps)} of its {len(entries)} items. First missing: item {position}{because}.\n")
