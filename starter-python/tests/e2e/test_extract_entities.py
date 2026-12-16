import pytest

from widget.attended.cli import METHODS_DIR, start_and_wait
from widget.generated.extract_entities.models import ExtractedEntities

BUNDLE_PATH = METHODS_DIR / "extract-entities" / "main.mthds"

SAMPLE_TEXT = (
    "Marie Curie joined the University of Paris in 1906, two years after Pierre Curie won recognition from the Royal Swedish Academy of Sciences."
)


@pytest.mark.inference
@pytest.mark.llm
@pytest.mark.pipelex_api
class TestExtractEntities:
    async def test_attended(self):
        # The attended lifecycle end to end on text input: one `start_and_wait` call, then narrow.
        bundle = BUNDLE_PATH.read_text()
        results = await start_and_wait(pipe_code="extract_entities.extract_entities", contents={"main.mthds": bundle}, inputs={"text": SAMPLE_TEXT})
        entities = ExtractedEntities.model_validate(results.main_stuff)
        assert any("Curie" in person for person in entities.people)
