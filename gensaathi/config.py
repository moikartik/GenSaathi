"""Names and settings in one place."""
import os
from pathlib import Path

APP_NAME = "GenSaathi"
TAGLINE = "Your generic medicine companion"
ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"

try:
    from dotenv import load_dotenv
    load_dotenv(ROOT / ".env")
except ImportError:
    pass


def sample_mode_default() -> bool:
    """Sample mode is on unless someone turns it off on purpose."""
    return os.getenv("SAMPLE_MODE", "1").strip().lower() not in {"0", "false", "no", "off"}
