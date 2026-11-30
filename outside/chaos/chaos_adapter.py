"""Toolbox ↔ CHAOS adapter (TTP 1). Wave 0 stub: W4 writes the real adapter."""
import json
import sys

if __name__ == "__main__":
    sys.stdout.write(json.dumps({"event": "error", "code": "failed", "message": "The CHAOS adapter isn't built yet"}) + "\n")
    sys.exit(1)
