"""Synthetic history generator (11-SEED §4–6)."""
from sie.datagen.generator import (
    Generator,
    GenResult,
    generate,
    load_or_generate,
    sanity_checks,
    training_frames,
    write,
)

__all__ = ["GenResult", "Generator", "generate", "load_or_generate", "sanity_checks", "training_frames", "write"]
