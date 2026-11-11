"""pytest setup for ml/procurement/tests.

Puts the ml/ folder FIRST on sys.path so `from procurement.<module> import ...` resolves whether or
not ml/procurement/__init__.py exists yet (without it the folder imports as a namespace package),
then this folder so tests can `import synth`. Shared fixtures:
  synth_dir     a 240-month synthetic hand-off folder (profile default, seed 7), written once per
                session - treat it as read-only (copy it, or use make_synth, to modify files);
  make_synth    factory make_synth(months=240, seed=7, profile='default', name=None, end='2026-10') -> Path,
                a fresh folder under the test's tmp_path;
  repo_root     the repository root (for the shared TS files the drift tests read).
Run: python -m pytest ml/procurement -q -p no:cacheprovider (never with -I or -s: the scientific stack
lives in the user site-packages).
"""
from __future__ import annotations

import sys
from collections.abc import Callable
from pathlib import Path

import pytest

TESTS_DIR = Path(__file__).resolve().parent
ML_DIR = TESTS_DIR.parents[1]
REPO_DIR = ML_DIR.parent

for _p in (str(TESTS_DIR), str(ML_DIR)):  # ML_DIR ends up at sys.path[0]
    if _p in sys.path:
        sys.path.remove(_p)
    sys.path.insert(0, _p)

import synth  # noqa: E402


@pytest.fixture(scope="session")
def repo_root() -> Path:
    return REPO_DIR


@pytest.fixture(scope="session")
def synth_dir(tmp_path_factory: pytest.TempPathFactory) -> Path:
    folder = tmp_path_factory.mktemp("synth") / "corn"
    synth.write_synth(folder)
    return folder


@pytest.fixture
def make_synth(tmp_path: Path) -> Callable[..., Path]:
    def make(months: int = synth.DEFAULT_MONTHS, seed: int = synth.DEFAULT_SEED, profile: str = synth.DEFAULT_PROFILE, name: str | None = None, end: str = synth.DEFAULT_END) -> Path:
        folder = tmp_path / (name or f"synth-{months}-{seed}-{profile}")
        synth.write_synth(folder, months=months, seed=seed, profile=profile, end=end)
        return folder

    return make
