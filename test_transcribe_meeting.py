from transcribe_meeting import (
    assign_speaker,
    build_segments,
    globalize_alignment,
    validate_canonical,
)


def test_globalize_alignment_preserves_zero_duration():
    units = [{"text": "啊", "start_time": 0.16, "end_time": 0.16}]
    result = globalize_alignment(units, 10.0, 11.0)
    assert result == [{"text": "啊", "start": 10.16, "end": 10.16, "zero_duration": True}]


def test_assign_speaker_uses_total_overlap_not_midpoint():
    sentence = {"start": 10.0, "end": 12.0}
    diar = [
        {"start": 10.0, "end": 11.6, "speaker": "Speaker 1"},
        {"start": 11.6, "end": 12.0, "speaker": "Speaker 2"},
    ]
    speaker, confidence = assign_speaker(sentence, diar, threshold=0.5)
    assert speaker == "Speaker 1"
    assert confidence == 0.8


def test_build_segments_splits_at_speaker_boundary_on_unit_boundary():
    units = [
        {"text": "好", "start": 10.0, "end": 10.3, "zero_duration": False},
        {"text": "的", "start": 10.3, "end": 10.7, "zero_duration": False},
        {"text": "那", "start": 10.9, "end": 11.2, "zero_duration": False},
        {"text": "么", "start": 11.2, "end": 11.5, "zero_duration": False},
    ]
    diar = [
        {"start": 9.9, "end": 10.8, "speaker": "Speaker 1"},
        {"start": 10.8, "end": 12.0, "speaker": "Speaker 2"},
    ]
    segments = build_segments(units, diar)
    assert [(x["speaker"], x["text"]) for x in segments] == [
        ("Speaker 1", "好的"), ("Speaker 2", "那么")
    ]


def test_validation_rejects_out_of_range_timestamp():
    payload = {"metadata": {"duration_seconds": 5}, "segments": [{"start": 0, "end": 6}]}
    errors = validate_canonical(payload)
    assert any("duration" in error for error in errors)
