"""woodshed-mcp's tools: read the practice record, and (at write level ``log``) log a session.

It reads the Woodshed app over HTTP (``WOODSHED_URL``, else ``http://127.0.0.1:<PORT or 8484>``)
and never opens its database. There is no tool that edits or deletes anything: a session
logged by mistake is fixed in the app.

``WOODSHED_MCP_WRITES`` is the write level: ``none`` (the default, and any unknown value, which
is logged) registers the three read tools; ``log`` adds ``log_practice``. Every tool carries
``@tier`` (remote.py): the reads are ``read`` and ``log_practice`` is ``everyday``, so an Access
service token can log only when ``MCP_AUTOMATION_TIERS`` includes ``everyday``.

Loose input is refused before anything is sent, with a message that says what would work: a
title that matches several songs or none (with the closest titles), a tempo for an exercise
that isn't current, a malformed date or one after tomorrow, minutes outside 1 to 600.
"""

from __future__ import annotations

import datetime as dt
import logging
import re
from collections.abc import Callable, Mapping
from typing import Annotated, Any, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import anyio.to_thread
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, ConfigDict, Field

from . import __version__
from .client import WoodshedClient, WoodshedError
from .lookup import unknown_with_suggestions
from .remote import request_state_security, tier
from .tools import ACT, READ_ONLY, trim_tools

log = logging.getLogger(__name__)

LEVELS = ("none", "log")
DEFAULT_APP_PORT = "8484"
STATUSES = ("queued", "bring_to_lesson", "learning", "playable", "mastered")
SONG_FIELDS = ("id", "title", "artist", "status", "tracks", "styles", "chords", "tab_url", "notes")
MAX_SESSIONS = 500  # the app's own cap on GET /api/sessions
NOTHING_LOGGED = "nothing was logged"
_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")

INSTRUCTIONS = (
    "Woodshed is a guitar practice notebook. Its song library doubles as the practice queue: each song has a "
    "status (queued, bring_to_lesson, learning, playable, mastered), practice tracks, styles and chords. Lessons "
    "hold the teacher's notes and the exercises currently assigned, each with a target tempo; the practice log "
    "holds sessions with minutes, a song, chord-change counts per minute and exercise tempos. "
    "get_songs lists the library, get_latest_lesson gives the current exercises with their best logged tempo, "
    "and get_recent_practice gives recent sessions with totals and the best change count and tempo so far."
)
LOG_INSTRUCTIONS = (
    " log_practice adds one session to the log; give a song by id or title and tempos only for current exercises. "
    "No tool here edits or deletes anything: a mistake is fixed in the app."
)

_warned_zones: set[str] = set()


# --- settings ---------------------------------------------------------------------------------
def write_level(env: Mapping[str, str]) -> str:
    """``WOODSHED_MCP_WRITES``: ``none`` (blank or unknown, the latter logged) or ``log``."""
    raw = (env.get("WOODSHED_MCP_WRITES") or "").strip()
    level = raw.lower()
    if not level:
        return "none"
    if level in LEVELS:
        return level
    log.warning("unknown WOODSHED_MCP_WRITES %r; using none (read-only)", raw)
    return "none"


def woodshed_url(env: Mapping[str, str]) -> str:
    """Where the app listens: ``WOODSHED_URL``, else loopback on its ``PORT`` (8484)."""
    url = (env.get("WOODSHED_URL") or "").strip()
    if not url:
        url = f"http://127.0.0.1:{(env.get('PORT') or '').strip() or DEFAULT_APP_PORT}"
    return url.rstrip("/")


def today_in(tz: str | None) -> str:
    """Today as ``YYYY-MM-DD`` in ``tz`` (an IANA name), or in the system zone when it is empty or unknown."""
    name = (tz or "").strip()
    if name:
        try:
            return dt.datetime.now(ZoneInfo(name)).date().isoformat()
        except (ZoneInfoNotFoundError, ValueError, OSError):
            if name not in _warned_zones:
                _warned_zones.add(name)
                log.warning("unknown WOODSHED_TZ %r; using the system's time zone", name)
    return dt.date.today().isoformat()


# --- arguments ------------------------------------------------------------------------------
class Change(BaseModel):
    """Chord changes counted in one minute between two chords (either order is the same pair)."""

    model_config = ConfigDict(extra="forbid")
    chord_a: Annotated[str, Field(min_length=1, max_length=20, description="A chord name, e.g. G")]
    chord_b: Annotated[str, Field(min_length=1, max_length=20, description="The other chord, e.g. C")]
    count: Annotated[int, Field(ge=0, le=300, description="Changes counted in one minute")]


class Tempo(BaseModel):
    """The tempo an exercise was played at."""

    model_config = ConfigDict(extra="forbid")
    exercise: Annotated[
        str | int, Field(description="A current exercise's id, or its name (any case; part of the name is enough)")
    ]
    bpm: Annotated[int, Field(ge=20, le=300, description="Beats per minute")]


Minutes = Annotated[int, Field(ge=1, le=600, description="Minutes practised, 1 to 600")]
SessionDate = Annotated[
    str | None, Field(description="YYYY-MM-DD, no later than tomorrow; leave out for today in Woodshed's time zone")
]
SongArg = Annotated[
    str | int | None,
    Field(description="The song practised: its id, or its title (any case; a unique part of the title is enough)"),
]
Status = Literal["queued", "bring_to_lesson", "learning", "playable", "mastered"]
Days = Annotated[int, Field(ge=1, le=365, description="How many days back, today included (1 to 365)")]
Notes = Annotated[str, Field(max_length=5000, description="Free-text notes for the session")]


# --- matching loose names -------------------------------------------------------------------------
def _key(text: str) -> str:
    return " ".join(text.casefold().split())


def _match(wanted: str, items: list[dict[str, Any]], name: str) -> list[dict[str, Any]]:
    """Items whose ``name`` equals ``wanted`` in any case; failing that, those containing it."""
    key = _key(wanted)
    exact = [i for i in items if _key(str(i.get(name, ""))) == key]
    return exact or [i for i in items if key in _key(str(i.get(name, "")))]


def resolve_song(song: str | int, songs: list[dict[str, Any]]) -> int:
    """The id of the one song ``song`` names, or a ToolError saying what would work."""
    if isinstance(song, int):
        if any(s.get("id") == song for s in songs):
            return song
        raise ToolError(f"No song has id {song}. get_songs lists the library; {NOTHING_LOGGED}.")
    found = _match(song, songs, "title")
    if len(found) == 1:
        return int(found[0]["id"])
    if found:
        listed = ", ".join(f"{s['title']!r} by {s.get('artist') or 'unknown'} (id {s['id']})" for s in found[:10])
        more = f" and {len(found) - 10} more" if len(found) > 10 else ""
        raise ToolError(
            f"{len(found)} songs match {song!r}: {listed}{more}. "
            f"Pass the song's id or its full title; {NOTHING_LOGGED}."
        )
    titles = [str(s.get("title", "")) for s in songs]
    hint = unknown_with_suggestions("The library", song, titles, fallback="get_songs lists it.")
    raise ToolError(f"{hint} Pass a song's id or its exact title; {NOTHING_LOGGED}.")


def resolve_exercise(exercise: str | int, current: list[dict[str, Any]]) -> int:
    """The id of the one current exercise ``exercise`` names, or a ToolError listing the current ones."""
    listed = ", ".join(f"{e['name']!r} (id {e['id']})" for e in current)
    if not current:
        raise ToolError(
            "There are no current exercises (no lesson yet, or the latest lesson has none), so no tempo can be "
            f"logged; {NOTHING_LOGGED}. Log the session without tempos, or add the exercises to a lesson first."
        )
    if isinstance(exercise, int):
        if any(e.get("id") == exercise for e in current):
            return exercise
        raise ToolError(
            f"Exercise id {exercise} isn't one of the current exercises: {listed}. Tempos are logged only for "
            f"the latest lesson's exercises; {NOTHING_LOGGED}."
        )
    found = _match(exercise, current, "name")
    if len(found) == 1:
        return int(found[0]["id"])
    if found:
        names = ", ".join(f"{e['name']!r} (id {e['id']})" for e in found)
        raise ToolError(f"{exercise!r} matches several current exercises: {names}. Pass the id; {NOTHING_LOGGED}.")
    hint = unknown_with_suggestions("The latest lesson", exercise, [str(e["name"]) for e in current])
    raise ToolError(
        f"{hint} The current exercises are {listed}; tempos are logged only for those. {NOTHING_LOGGED.capitalize()}."
    )


def check_date(date: str | None, today: str) -> str:
    """``date`` if it is a real ``YYYY-MM-DD`` no later than tomorrow, ``today`` if it is empty, else a ToolError."""
    if date is None or not date.strip():
        return today
    date = date.strip()
    try:
        if not _DATE.fullmatch(date):
            raise ValueError(date)
        day = dt.date.fromisoformat(date)
    except ValueError:
        raise ToolError(
            f"date must be a real date written YYYY-MM-DD, like 2026-01-31 (got {date!r}); leave it out for today "
            f"({today}). {NOTHING_LOGGED.capitalize()}."
        ) from None
    tomorrow = dt.date.fromisoformat(today) + dt.timedelta(days=1)
    if day > tomorrow:
        raise ToolError(
            f"date {date} is later than tomorrow ({tomorrow.isoformat()}); sessions are logged for days already "
            f"practised. {NOTHING_LOGGED.capitalize()}."
        )
    return date


def song_item(song: Mapping[str, Any]) -> dict[str, Any]:
    """The coach summary's song shape: what an assistant needs, never the chart body."""
    return {k: song.get(k) for k in SONG_FIELDS}


# --- the server -------------------------------------------------------------------------------
def build_server(writes: str, client: WoodshedClient, tz: str | None) -> MCPServer:
    """A server with the read tools, plus ``log_practice`` when ``writes`` is ``log`` (any other value is
    ``none``). The tools call ``client``; ``tz`` is ``WOODSHED_TZ``, for today's date."""
    level = writes if writes in LEVELS else "none"
    mcp = MCPServer(
        "woodshed",
        version=__version__,
        instructions=INSTRUCTIONS + (LOG_INSTRUCTIONS if level == "log" else " Nothing here can change anything."),
        # The siblings' request-state policy; it only matters for a costly tool, and there is none.
        request_state_security=request_state_security(),
    )

    async def get(path: str, params: Mapping[str, Any] | None = None) -> Any:
        try:
            return await anyio.to_thread.run_sync(client.get, path, params)
        except WoodshedError as exc:
            raise ToolError(f"Woodshed: {exc.message}") from None

    @mcp.tool(title="Get songs", annotations=READ_ONLY)
    @tier("read")
    async def get_songs(status: Status | None = None, track: str | None = None, style: str | None = None) -> dict:
        """List the song library: id, title, artist, status, practice tracks, styles, chords, tab link and notes.

        Filter by status, by practice track (e.g. "open chords") or by style (e.g. "Alternative"); tags match in
        any case.
        """
        params = {"status": status, "track": (track or "").strip() or None, "style": (style or "").strip() or None}
        songs = await get("/api/songs", {k: v for k, v in params.items() if v})
        return {"count": len(songs), "songs": [song_item(s) for s in songs]}

    @mcp.tool(title="Get recent practice", annotations=READ_ONLY)
    @tier("read")
    async def get_recent_practice(days: Days = 14) -> dict:
        """Practice sessions from the last `days` days (today included), newest first, each with its song,
        chord-change counts and exercise tempos. Also the totals for the window (minutes, sessions, days
        practised) and, from the whole log, the best change count per chord pair and best tempo per exercise.
        """
        today = today_in(tz)
        since = (dt.date.fromisoformat(today) - dt.timedelta(days=days - 1)).isoformat()
        sessions = await get("/api/sessions", {"since": since, "limit": MAX_SESSIONS})
        summary = await get("/api/coach/summary")
        out = {
            "today": today,
            "since": since,
            "totals": {
                "minutes": sum(int(s.get("minutes") or 0) for s in sessions),
                "sessions": len(sessions),
                "days_practiced": len({s.get("date") for s in sessions}),
            },
            "sessions": sessions,
            "best_changes": summary.get("best_changes", []),
            "best_tempos": summary.get("best_tempos", []),
        }
        if len(sessions) >= MAX_SESSIONS:
            out["truncated"] = f"only the newest {MAX_SESSIONS} sessions; ask for fewer days"
        return out

    @mcp.tool(title="Get the latest lesson", annotations=READ_ONLY)
    @tier("read")
    async def get_latest_lesson() -> dict:
        """The latest lesson (date, teacher's notes, songs) and the current exercises: the latest lesson's, each
        with its target tempo and the best tempo logged for it so far. `lesson` is null before the first lesson."""
        latest = await get("/api/lessons/latest")
        return {"lesson": latest.get("lesson"), "current_exercises": latest.get("current_exercises", [])}

    if level == "log":
        register_log_practice(mcp, client, tz, get)

    trim_tools(mcp)
    return mcp


def register_log_practice(
    mcp: MCPServer,
    client: WoodshedClient,
    tz: str | None,
    get: Callable[..., Any],
) -> None:
    @mcp.tool(title="Log a practice session", annotations=ACT)
    @tier("everyday")
    async def log_practice(
        minutes: Minutes,
        date: SessionDate = None,
        song: SongArg = None,
        changes: list[Change] | None = None,
        tempos: list[Tempo] | None = None,
        notes: Notes = "",
    ) -> dict:
        """Add one practice session to Woodshed's practice log, marked as logged by the assistant: the date,
        minutes practised, optionally the song worked on, chord-change counts (changes in one minute between
        two chords) and the tempo each current exercise was played at, and notes. Returns the session as stored.

        Nothing logged here can be edited or deleted from here: the owner fixes a mistake in the app's log.
        Each call adds a new session, so call it once per session. A song title that matches several songs or
        none, a tempo for an exercise that isn't current, a malformed date or one after tomorrow, or minutes
        outside 1 to 600 is refused with what would work, and nothing is logged.
        """
        if not 1 <= minutes <= 600:
            raise ToolError(f"minutes must be a whole number from 1 to 600 (got {minutes}); {NOTHING_LOGGED}.")
        day = check_date(date, today_in(tz))
        body: dict[str, Any] = {"date": day, "minutes": minutes}
        if song is not None and not (isinstance(song, str) and not song.strip()):
            body["song_id"] = resolve_song(song.strip() if isinstance(song, str) else song, await get("/api/songs"))
        rows = []
        if tempos:
            current = (await get("/api/lessons/latest")).get("current_exercises", [])
            rows = [{"exercise_id": resolve_exercise(t.exercise, current), "bpm": t.bpm} for t in tempos]
        body.update(
            notes=notes.strip(),
            source="mcp",
            changes=[
                {"chord_a": c.chord_a.strip(), "chord_b": c.chord_b.strip(), "count": c.count} for c in changes or []
            ],
            tempos=rows,
        )
        try:
            created: dict[str, Any] = await anyio.to_thread.run_sync(client.post, "/api/sessions", body)
        except WoodshedError as exc:
            if exc.status is None:
                raise ToolError(
                    f"{exc.message} The session may or may not have been logged: check get_recent_practice before "
                    "trying again."
                ) from None
            raise ToolError(f"Woodshed refused the session: {exc.message}. {NOTHING_LOGGED.capitalize()}.") from None
        log.info("Logged session %s (%s, %s min) for the assistant", created.get("id"), day, minutes)
        return created
