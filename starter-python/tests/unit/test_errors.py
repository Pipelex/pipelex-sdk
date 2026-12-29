import io
import json
from typing import Any

import pytest
from mthds.protocol.problem.models import Problem
from pipelex_sdk.artifact_models import STORED_TEXT_CONCEPTS_MISSING, ArtifactScope, DownloadArtifactsResult
from pipelex_sdk.errors import (
    ApiResponseError,
    ApiUnreachableError,
    ArtifactAuthenticationError,
    ArtifactOperationError,
    InvalidLocalSourceError,
    RunFailedError,
    RunLifecycleUnavailableError,
    RunTimeoutError,
    StoredTextLoadError,
    UnsupportedUploadCapabilityError,
    UploadAuthenticationError,
    run_failed_problem,
)
from pipelex_sdk.runs import RunResults, RunStatus
from rich.console import Console

from widget.errors import ErrorPresentation, RunCommand, present_error, print_error, problem_lines

RETRY_NO = "Retry: running it again unchanged will fail the same way."
RETRY_YES = "Retry: running it again can succeed."
RETRY_UNKNOWN = "Retry: the run may already have started, so look it up by its id before running it again, or it is paid for twice."
WHO_ACTS_METHOD = "Who acts: whoever authors the method, by changing it."
WHO_ACTS_RUNTIME = "Who acts: nobody on your side: the service failed, and nothing you sent caused it."

#: A failed run's own problem, as the runtime stores it for content the provider refused.
MODEL_REFUSAL: dict[str, Any] = {
    "type": "https://mthds.ai/errors/model.content_refused",
    "title": "The provider refused the content",
    "detail": "The model 'gpt-5.5' or its provider refused the request's content on policy grounds.",
    "code": "model.content_refused",
    "domain": "input",
    "retry": "no",
    "next_step": {
        "kind": "change_input",
        "detail": "Change the inputs so that they meet the provider's content policy, then send the request again.",
    },
    "location": {"pipe": "draft_pitch"},
}


def _problem(**members: Any) -> Problem:
    """A problem document as the API sends one, with the members a test does not name filled in."""
    document: dict[str, Any] = {
        "type": "https://mthds.ai/errors/runtime.unexpected",
        "title": "An unexpected error occurred",
        "detail": "The runtime met an unexpected error.",
        "code": "runtime.unexpected",
        "domain": "runtime",
        "retry": "no",
        "next_step": {"kind": "report", "detail": "Report this to whoever runs the runtime."},
    }
    document.update(members)
    return Problem.model_validate(document)


def _refusal(status: int, status_text: str, problem: Problem | None = None, *, may_start_run: bool = False) -> ApiResponseError:
    """An answer the API refused, as the SDK raises it: with the problem document it sent, or with none, read by its status."""
    body = json.dumps(problem.as_wire()) if problem is not None else ""
    return ApiResponseError(
        f"API POST /v1/start failed ({status})",
        api_url="https://api.pipelex.com",
        status=status,
        status_text=status_text,
        response_body=body,
        problem=problem,
        may_start_run=may_start_run,
    )


def _failed_run(status: RunStatus, run_error: dict[str, Any] | None = None) -> RunFailedError:
    """A run that ended without a result, as `wait_for_result` raises it: `run.failed`, with the run's own problem nested."""
    nested = Problem.model_validate(run_error) if run_error is not None else None
    return RunFailedError(
        f"Run finished with status {status}",
        run_id="run-9",
        status=status,
        problem=run_failed_problem(run_id="run-9", status=status, run_error=nested),
    )


def _stored_text_failure(*, reason: str, answered_in_one_request: bool = False) -> StoredTextLoadError:
    """A long text of a finished run's result that failed to load, as the SDK raises it.

    `answered_in_one_request` is a self-hosted runner's one-request answer, which the SDK hands back as
    `wire_results` because nothing else holds it; a durable run's result leaves it unset.
    """
    wire = RunResults(pipeline_run_id="run-9", main_stuff={}, tokens_usages=None, usage_assembly_error=None) if answered_in_one_request else None
    return StoredTextLoadError(
        f"The stored text at $ could not be loaded ({reason}).",
        uri="pipelex-storage://org/runs/run-9/generated/ab/value.txt",
        path="$",
        reason=reason,
        wire_results=wire,
    )


class TestPresentError:
    def test_a_lost_answer_naming_its_run_says_to_look_the_run_up(self):
        # The platform's `run.outcome_unknown` names the run it lost the answer for, so the hint names its id.
        presentation = present_error(
            _refusal(
                502,
                "Bad Gateway",
                _problem(
                    type="https://mthds.ai/errors/run.outcome_unknown",
                    title="The runtime cannot tell whether the run started or finished",
                    detail="The run 'run-9' was sent on, and its answer was lost.",
                    code="run.outcome_unknown",
                    retry="outcome_unknown",
                    next_step={
                        "kind": "read_run",
                        "detail": "Read the run 'run-9' to learn its outcome, and never send the request again automatically.",
                    },
                    pipeline_run_id="run-9",
                ),
                may_start_run=True,
            ),
            command=RunCommand.ATTENDED,
        )
        assert presentation.message == "The API answered 502 Bad Gateway."
        assert presentation.hint is not None
        assert "widget detached status run-9" in presentation.hint
        assert RETRY_UNKNOWN in presentation.details

    def test_a_start_whose_outcome_is_unknown_says_where_to_look_for_the_run(self):
        presentation = present_error(_refusal(502, "Bad Gateway", may_start_run=True), command=RunCommand.ATTENDED)
        assert presentation.message == "The API answered 502 Bad Gateway."
        assert presentation.hint is not None
        assert "run history" in presentation.hint
        assert RETRY_UNKNOWN in presentation.details

    def test_a_server_fault_on_a_read_can_be_retried_and_has_no_hint(self):
        presentation = present_error(_refusal(502, "Bad Gateway"), command=RunCommand.ATTENDED)
        assert presentation.message == "The API answered 502 Bad Gateway."
        assert presentation.details == (
            "Reason: The runtime or a service it depends on is unavailable — The runtime, or a service it depends on, is unavailable.",
            WHO_ACTS_RUNTIME,
            # A step to retry is the retry line's to say, so no next step repeats it.
            RETRY_YES,
            "For support: runtime.unavailable",
        )
        assert presentation.hint is None

    def test_a_retry_after_is_named_on_the_retry_line(self):
        presentation = present_error(
            ApiResponseError(
                "API GET /v1/runs/run-9 failed (429)",
                api_url="https://api.pipelex.com",
                status=429,
                status_text="Too Many Requests",
                response_body="",
                headers={"retry-after": "7"},
            ),
            command=RunCommand.ATTENDED,
        )
        assert "Retry: running it again can succeed in 7 seconds." in presentation.details

    def test_lifecycle_unavailable_hints_attended_from_detached(self):
        # `widget detached` on a self-hosted runner: `widget attended` runs the method there in one request.
        presentation = present_error(RunLifecycleUnavailableError("no run store", api_url="http://localhost:8000"), command=RunCommand.DETACHED)
        assert presentation.message == "The server at http://localhost:8000 does not run durable runs."
        assert presentation.hint is not None
        assert "widget attended" in presentation.hint

    def test_a_runner_without_asynchronous_execution_hints_attended_from_detached(self):
        # The runner's refusal of a `/start` in its synchronous orchestration: `runtime.unsupported`, naming the capability.
        problem = _problem(
            type="https://mthds.ai/errors/runtime.unsupported",
            title="This runtime cannot do what was asked",
            detail="Asynchronous pipeline execution is not enabled on this deployment.",
            code="runtime.unsupported",
            domain="operator",
            params={"capability": "asynchronous execution"},
            next_step={"kind": "change_input", "detail": "Send a request that does not need asynchronous execution."},
        )
        presentation = present_error(_refusal(501, "Not Implemented", problem), command=RunCommand.DETACHED)
        assert presentation.message == "The server at https://api.pipelex.com runs a method only while you wait, so it does not run durable runs."
        assert presentation.hint is not None
        assert "widget attended" in presentation.hint
        assert (
            "Reason: This runtime cannot do what was asked — Asynchronous pipeline execution is not enabled on this deployment."
            in presentation.details
        )

    @pytest.mark.parametrize("capability", ["the durable run lifecycle", "asynchronous execution", "synchronous execution"])
    def test_a_declined_run_never_sends_attended_back_to_itself(self, capability: str):
        # `widget attended` already falls back to one request, so a refusal reaching it points elsewhere.
        problem = _problem(
            type="https://mthds.ai/errors/runtime.unsupported",
            title="This runtime cannot do what was asked",
            code="runtime.unsupported",
            domain="operator",
            params={"capability": capability},
        )
        presentation = present_error(_refusal(501, "Not Implemented", problem), command=RunCommand.ATTENDED)
        assert presentation.hint is not None
        assert "widget attended" not in presentation.hint
        assert "PIPELEX_BASE_URL" in presentation.hint

    def test_a_server_declining_one_request_runs_never_sends_detached_to_attended(self):
        problem = _problem(
            type="https://mthds.ai/errors/runtime.unsupported",
            title="This runtime cannot do what was asked",
            code="runtime.unsupported",
            domain="operator",
            params={"capability": "synchronous execution"},
        )
        presentation = present_error(_refusal(501, "Not Implemented", problem), command=RunCommand.DETACHED)
        assert presentation.message == "The server at https://api.pipelex.com does not run a method in one request."
        assert presentation.hint is not None
        assert "widget attended" not in presentation.hint

    def test_a_refused_start_reads_out_the_reason_the_fault_who_acts_the_next_step_and_the_support_line(self, refused_start: ApiResponseError):
        # Every route raises the typed error, so a method the plane will not run says why, where and what to do.
        presentation = present_error(refused_start, command=RunCommand.ATTENDED)
        assert presentation.message == "The API answered 422 Unprocessable Entity."
        assert presentation.details == (
            "Reason: The method does not validate.",
            "In pipe draft_pitch, field model: Pipe 'draft_pitch' (PipeLLM), field 'model': Model handle 'gpt-5.1' was not found in the model deck"
            "\n\nDid you mean: gpt-5.5, gpt-5.4, gpt-5.6-sol, gpt-5.4-pro, gpt-5.6-luna",
            WHO_ACTS_METHOD,
            "Next step: Fix each fault the problem's errors list, then validate the method again.",
            RETRY_NO,
            "For support: method.invalid · request req_a3dd6900-7909-48d3-b551-0140e73ac7fc",
        )
        # The next step is the advice, so no hint competes with it.
        assert presentation.hint is None

    @pytest.mark.parametrize(("status", "status_text"), [(401, "Unauthorized"), (403, "Forbidden")])
    def test_a_bare_credential_refusal_hints_the_api_key(self, status: int, status_text: str):
        presentation = present_error(_refusal(status, status_text), command=RunCommand.ATTENDED)
        assert presentation.message == f"The API answered {status} {status_text}."
        assert "Who acts: whoever owns the account, by changing a credential, a plan or a role." in presentation.details
        assert presentation.hint is not None
        assert "PIPELEX_API_KEY" in presentation.hint

    def test_the_api_s_own_credential_refusal_hints_the_api_key(self):
        problem = _problem(
            title="The credential was refused",
            detail="The API key is not valid.",
            code="auth.invalid_credential",
            domain="account",
            next_step={"kind": "check_credentials", "detail": "Check the API key the request sends."},
            request_id="req_1",
        )
        presentation = present_error(_refusal(401, "Unauthorized", problem), command=RunCommand.ATTENDED)
        assert presentation.hint is not None
        assert "PIPELEX_API_KEY" in presentation.hint
        assert "Next step: Check the API key the request sends." in presentation.details
        assert "For support: auth.invalid_credential · request req_1" in presentation.details

    def test_unreachable_hints_base_url(self):
        presentation = present_error(ApiUnreachableError("connect failed", api_url="http://nowhere.invalid"), command=RunCommand.ATTENDED)
        assert presentation.message == "Could not reach the Pipelex API at http://nowhere.invalid."
        assert presentation.hint is not None
        assert "PIPELEX_BASE_URL" in presentation.hint
        assert RETRY_YES in presentation.details
        # No answer came to read: the URL or the network is as likely the cause as the service.
        assert not any(line.startswith("Who acts:") for line in presentation.details)

    def test_timeout_reads_as_unreachable_in_time(self):
        error = ApiUnreachableError("timed out", api_url="http://slow.invalid", network_code="ABORT_TIMEOUT", timeout_seconds=30.0)
        assert error.problem.code == "client.timeout"
        presentation = present_error(error, command=RunCommand.ATTENDED)
        assert presentation.message == "The Pipelex API at http://slow.invalid did not answer in time."
        assert presentation.hint is not None
        assert "PIPELEX_BASE_URL" in presentation.hint
        assert not any(line.startswith("Who acts:") for line in presentation.details)

    def test_run_timeout_hints_status_and_wait(self):
        presentation = present_error(RunTimeoutError("too slow", run_id="run-9", timeout_seconds=1200.0), command=RunCommand.ATTENDED)
        assert presentation.hint == (
            "Look the run up with `widget detached status run-9`, or wait for it with `widget detached wait run-9`, rather than start it again."
        )
        assert "For support: run run-9 · client.follow_failed" in presentation.details

    def test_run_failed_reads_out_the_run_s_own_problem(self):
        presentation = present_error(_failed_run(RunStatus.FAILED, MODEL_REFUSAL), command=RunCommand.ATTENDED)
        assert presentation.message == "Run run-9 failed."
        assert presentation.details == (
            "Reason: The provider refused the content — The model 'gpt-5.5' or its provider refused the request's content on policy grounds.",
            "Who acts: you, by changing the inputs or the request.",
            "Next step: Change the inputs so that they meet the provider's content policy, then send the request again.",
            RETRY_NO,
            # The run's problem names no run, so the failed run's id is quoted for it.
            "For support: run run-9 · model.content_refused",
        )
        assert presentation.hint is None

    def test_run_failed_without_a_problem_still_says_what_happened(self):
        presentation = present_error(_failed_run(RunStatus.FAILED), command=RunCommand.ATTENDED)
        assert presentation.message == "Run run-9 failed, and no reason was recorded for it."
        # The platform's own sentence is kept: with no problem stored it is the only thing that says what happened.
        assert presentation.details == ("The platform said: The run 'run-9' ended as 'FAILED', without success.",)
        assert presentation.hint is not None
        assert "support" in presentation.hint
        assert "run-9" in presentation.hint

    def test_a_cancelled_run_without_a_problem_is_told_to_start_again(self):
        presentation = present_error(_failed_run(RunStatus.CANCELLED), command=RunCommand.ATTENDED)
        assert presentation.message == "Run run-9 was cancelled, and no reason was recorded for it."
        assert presentation.hint is not None
        assert "start it again" in presentation.hint.lower()

    def test_unsupported_upload_capability_hints_the_hosted_api(self):
        presentation = present_error(UnsupportedUploadCapabilityError("no upload grant route here"), command=RunCommand.ATTENDED)
        assert presentation.message == "no upload grant route here"
        assert presentation.hint is not None
        assert "PIPELEX_BASE_URL" in presentation.hint

    def test_upload_authentication_hints_api_key(self):
        presentation = present_error(UploadAuthenticationError("not authorized (401)", status=401), command=RunCommand.ATTENDED)
        assert presentation.hint is not None
        assert "PIPELEX_API_KEY" in presentation.hint

    def test_an_unreadable_local_file_says_what_to_change(self):
        presentation = present_error(InvalidLocalSourceError("cannot read", source="/nope.pdf"), command=RunCommand.ATTENDED)
        assert presentation.message == "cannot read"
        assert "Next step: Give a readable file as the input '/nope.pdf', then send the request again." in presentation.details
        assert presentation.hint is None

    def test_artifact_authentication_hints_api_key(self):
        verdict = DownloadArtifactsResult(scope=ArtifactScope.MAIN_STUFF, all_saved=False)
        presentation = present_error(ArtifactAuthenticationError("not authorized (401)", status=401, verdict=verdict), command=RunCommand.ATTENDED)
        assert presentation.hint is not None
        assert "PIPELEX_API_KEY" in presentation.hint

    def test_an_artifact_failure_never_says_to_run_it_again(self):
        presentation = present_error(ArtifactOperationError("outputs/ is a file"), command=RunCommand.ATTENDED)
        assert presentation.message == "outputs/ is a file"
        assert presentation.hint is not None
        # The run itself succeeded: a hint that sent the reader back to run it again would cost them.
        assert "no need to run it again" in presentation.hint

    @pytest.mark.parametrize(
        ("problem", "expected_lines"),
        [
            pytest.param(
                _problem(
                    title="Bad input",
                    detail="Missing required input 'text'.",
                    code="input.missing",
                    domain="input",
                    next_step={"kind": "change_input", "detail": "Give it."},
                ),
                (
                    "Reason: Bad input — Missing required input 'text'.",
                    "Who acts: you, by changing the inputs or the request.",
                    "Next step: Give it.",
                    RETRY_NO,
                    "For support: input.missing",
                ),
                id="title and detail",
            ),
            pytest.param(
                _problem(
                    title="The method does not validate",
                    detail="The method does not validate.",
                    code="method.invalid",
                    domain="method",
                    next_step={"kind": "change_method", "detail": "Fix each fault."},
                    errors=[
                        {"code": "model.unknown", "detail": "Model handle 'gpt-5.1' was not found.", "location": {"pipe": "draft_pitch"}},
                        {"code": "method.syntax", "detail": "Unexpected token.", "location": {"file": "main.mthds", "line": 3}},
                        {"code": "method.concept_unresolved", "detail": "No concept 'Topic'.", "suggestions": ["Topics"]},
                    ],
                ),
                (
                    "Reason: The method does not validate.",
                    "In pipe draft_pitch: Model handle 'gpt-5.1' was not found.",
                    "In main.mthds:3: Unexpected token.",
                    "Fault: No concept 'Topic'. (did you mean: Topics)",
                    WHO_ACTS_METHOD,
                    "Next step: Fix each fault.",
                    RETRY_NO,
                    "For support: method.invalid",
                ),
                id="faults with their location",
            ),
            pytest.param(
                _problem(
                    detail="Pipe 'a' fails. Pipe 'b' fails.",
                    code="method.invalid",
                    domain="method",
                    errors=[{"code": "x.y", "detail": "Pipe 'a' fails.", "location": {"pipe": "a"}}, {"code": "x.y", "detail": "Pipe 'b' fails."}],
                ),
                (
                    "Reason: An unexpected error occurred — Pipe 'a' fails. Pipe 'b' fails.",
                    "In pipe a",
                    WHO_ACTS_METHOD,
                    "Next step: Report this to whoever runs the runtime.",
                    RETRY_NO,
                    "For support: method.invalid",
                ),
                id="faults the reason already says",
            ),
            pytest.param(
                _problem(
                    code="client.outcome_unknown",
                    retry="outcome_unknown",
                    pipeline_run_id="run-9",
                    next_step={"kind": "read_run", "detail": "Read the run."},
                ),
                (
                    "Reason: An unexpected error occurred — The runtime met an unexpected error.",
                    WHO_ACTS_RUNTIME,
                    "Next step: Read the run.",
                    RETRY_UNKNOWN,
                    "For support: run run-9 · client.outcome_unknown",
                ),
                id="outcome unknown",
            ),
            pytest.param(
                _problem(code="pipelex.something_new", domain="nobody-knows", retry="maybe", next_step={"kind": "dance", "detail": "Do it."}),
                (
                    "Reason: An unexpected error occurred — The runtime met an unexpected error.",
                    # A domain or a verdict this version does not know reads as the family's, then as the safe one.
                    WHO_ACTS_RUNTIME,
                    "Next step: Do it.",
                    RETRY_NO,
                    "For support: pipelex.something_new",
                ),
                id="members this version does not know",
            ),
        ],
    )
    def test_problem_lines_read_out_what_the_problem_carries(self, problem: Problem, expected_lines: tuple[str, ...]):
        assert problem_lines(problem) == expected_lines

    def test_the_request_id_and_the_run_join_the_support_line(self):
        assert problem_lines(_problem(), request_id="req_1", run_id="run-9")[-1] == "For support: run run-9 · runtime.unexpected · request req_1"

    def test_print_error_prints_the_message_the_details_and_the_hint(self):
        buffer = io.StringIO()
        print_error(Console(file=buffer, width=200), ErrorPresentation(message="Run run-9 failed.", hint="Do this.", details=("Reason: it broke.",)))
        rendered = buffer.getvalue()
        assert "Error: Run run-9 failed." in rendered
        assert "Reason: it broke." in rendered
        assert "Hint: Do this." in rendered

    def test_print_error_hangs_a_multi_line_detail_under_its_label(self):
        # A refused method's fault ends with a blank line and the model names it suggests instead; at
        # the margin, that suggestion would read as a line of its own.
        buffer = io.StringIO()
        print_error(
            Console(file=buffer, width=200),
            ErrorPresentation(message="Refused.", hint=None, details=("Reason: Unknown model.\n\nDid you mean: gpt-5?",)),
        )
        assert buffer.getvalue() == "Error: Refused.\n  Reason: Unknown model.\n\n    Did you mean: gpt-5?\n"

    def test_print_error_prints_server_text_verbatim_rather_than_as_markup(self):
        # A problem's detail is the runtime's text: a bracketed span in it must neither vanish as a
        # style tag nor crash the print as an unmatched closing tag.
        buffer = io.StringIO()
        presentation = ErrorPresentation(message="Bad value [x] in [/y].", hint=None, details=("Reason: list [1, 2] [bold]",))
        print_error(Console(file=buffer, width=200), presentation)
        rendered = buffer.getvalue()
        assert "Bad value [x] in [/y]." in rendered
        assert "Reason: list [1, 2] [bold]" in rendered


class TestStoredTextFailure:
    """A run that finished, one of whose long texts could not be loaded from the run's storage."""

    @staticmethod
    def _failure() -> StoredTextLoadError:
        return StoredTextLoadError(
            "The stored text at $.summary could not be loaded: the request timed out.",
            uri="pipelex-storage://org/runs/run-9/generated/ab/value.txt",
            path="$.summary",
            reason="timeout",
        )

    def test_is_never_the_api_out_of_reach_nor_files_that_failed_to_save(self):
        presentation = present_error(self._failure(), command=RunCommand.ATTENDED)
        assert presentation.message.startswith("The run finished, but its result could not be loaded:")
        assert "did not answer in time" not in presentation.message
        assert presentation.hint is not None
        assert "saving its files" not in presentation.hint
        assert "Where: $.summary in the result" in presentation.details
        assert "Why: timeout" in presentation.details

    def test_a_durable_run_is_read_again_by_its_id_when_a_second_try_can_pass(self):
        presentation = present_error(self._failure(), command=RunCommand.ATTENDED)
        assert presentation.hint == (
            "The run's result is kept, and this failure can pass on a second try: "
            "read it again with `widget detached wait <run id>`, which does not run the method again."
        )
        # The read's verdict is folded into the hint, never printed as a line that would invite a second paid run.
        assert not any(line.startswith("Retry:") for line in presentation.details)

    def test_a_failure_a_second_try_meets_again_is_never_sent_round_to_another_run(self):
        too_large = _stored_text_failure(reason="too_large", answered_in_one_request=True)
        one_request = present_error(too_large, command=RunCommand.ATTENDED)
        assert one_request.hint is not None
        assert "would meet the same failure" in one_request.hint
        assert "runs the method again" not in one_request.hint
        durable = present_error(_stored_text_failure(reason="too_large"), command=RunCommand.ATTENDED)
        assert durable.hint == "The run's result is kept, but reading it again would meet the same failure."

    def test_a_result_not_yet_whole_is_read_again_on_a_durable_run_and_never_on_a_one_request_one(self):
        durable = present_error(_stored_text_failure(reason=STORED_TEXT_CONCEPTS_MISSING), command=RunCommand.ATTENDED)
        assert durable.hint is not None
        assert "can pass on a second try" in durable.hint
        one_request = present_error(
            _stored_text_failure(reason=STORED_TEXT_CONCEPTS_MISSING, answered_in_one_request=True), command=RunCommand.ATTENDED
        )
        assert one_request.hint is not None
        assert "would meet the same failure" in one_request.hint

    @pytest.mark.parametrize("carries_the_result", [True, False])
    def test_a_form_the_sdk_cannot_read_says_to_upgrade_it_and_never_that_the_result_is_lost(self, carries_the_result: bool):
        # The SDK hands the result back for this reason on a durable run too, so carrying it says nothing about what is kept.
        presentation = present_error(
            _stored_text_failure(reason="concepts_unreadable", answered_in_one_request=carries_the_result), command=RunCommand.ATTENDED
        )
        assert presentation.hint is not None
        assert "uv lock --upgrade-package pipelex-sdk" in presentation.hint
        assert "widget detached wait" in presentation.hint
        assert "nowhere else" not in presentation.hint

    def test_a_result_a_self_hosted_runner_answered_in_one_request_is_run_again_since_it_is_kept_nowhere(self):
        # `start_and_wait`'s one-request path on a runner with no durable runs sets `wire_results`: there is no run to read.
        presentation = present_error(_stored_text_failure(reason="timeout", answered_in_one_request=True), command=RunCommand.ATTENDED)
        assert presentation.hint is not None
        assert "kept it nowhere else" in presentation.hint
        assert "runs the method again" in presentation.hint
        assert "widget detached" not in presentation.hint
