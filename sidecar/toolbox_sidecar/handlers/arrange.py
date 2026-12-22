"""arrange.prepare (Phase 29): everything the music tools need to know about a file.

Params: either one file ``{path, outDir, role?, fileKey?, words?, bpm?}`` or the
stems of one song ``{files: [{path, outDir, role?, fileKey?, words?}], bpm?}``,
which share one beat grid. Each file gets ``<outDir>/track.json`` (arrange.Track).
"""

from __future__ import annotations

from typing import Any

from ..registry import Context, handler


@handler("arrange.prepare")
def prepare(ctx: Context, params: dict[str, Any]) -> dict[str, Any]:
    from ..arrange import pipeline

    return pipeline.run(ctx, params)
