"""Beat grids for the music tools (Phase 29, SPEC "A finer beat grid").

Public functions:

- ``analyse.fit_grid``: one signal (plus hints) to a ``Grid``
- ``register.register_files`` / ``register.offset_scores``: how far one file sits from another
- ``tempo.match_tempo``: half, same or double time, whichever stretches least
"""

from __future__ import annotations
