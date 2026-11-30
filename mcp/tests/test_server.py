"""woodshed-mcp's tools, against a fake Woodshed (a stub client that records every call).

Calls go through the SDK's in-process client, so arguments are validated against each tool's
input schema as a real MCP call would be, and the caller is local (every tier allowed).
"""

from __future__ import annotations

import datetime as dt
import json
import logging
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from mcp import Client

from woodshed_mcp import remote, server
from woodshed_mcp.client import WoodshedError

TZ = "Pacific/Kiritimati"  # UTC+14: a different date from UTC most of the day

SONGS = [
    {"id": 1, "title": "Zombie", "artist": "Band A", "status": "learning"},
    {"id": 2, "title": "The General", "artist": "Band B", "status": "queued"},
    {"id": 3, "title": "The Story", "artist": "Band C", "status": "playable"},
    {"id": 4, "title": "Black", "artist": "Band D", "status": "queued"},
    {"id": 5, "title": "Wicked Game", "artist": "Band E", "status": "queued"},
]
for _s in SONGS:
    _s.update(
        tracks=["open chords"],
        styles=["Alternative"],
        chords=["Em", "C"],
        tab_url=None,
        notes="",
        format=None,
        bpm=None,
        photo=None,
        has_body=False,
        has_photo=False,
        created_at="2026-01-01T00:00:00Z",
        updated_at="2026-01-01T00:00:00Z",
    )

LESSON = {
    "id": 7,
    "date": "2026-06-02",
    "notes": "Slow down.",
    "songs": [{"id": 1, "title": "Zombie", "artist": "Band A", "status": "learning"}],
    "exercises": [{"id": 11, "name": "Spider", "details": "", "target_bpm": 60}],
}
CURRENT = [
    {"id": 11, "name": "Spider", "details": "", "target_bpm": 60, "best_bpm": 72, "best_date": "2026-06-01"},
    {"id": 12, "name": "Chromatic run", "details": "", "target_bpm": None, "best_bpm": None, "best_date": None},
]
ALL_EXERCISES = {11: "Spider", 12: "Chromatic run", 13: "Trill"}  # 13 is not current


class FakeWoodshed:
    """Stands in for WoodshedClient: answers from the data above and records every call."""

    def __init__(self, sessions: list[dict[str, Any]] | None = None, refuse: str | None = None) -> None:
        self.calls: list[tuple[str, str, Any]] = []
        self.sessions = sessions or []
        self.refuse = refuse  # an {error} the POST answers with, as the app's 400

    @property
    def posts(self) -> list[tuple[str, Any]]:
        return [(path, body) for method, path, body in self.calls if method == "POST"]

    def get(self, path: str, params: dict[str, Any] | None = None) -> Any:
        self.calls.append(("GET", path, dict(params or {})))
        if path == "/api/songs":
            return SONGS
        if path == "/api/lessons/latest":
            return {"lesson": LESSON, "current_exercises": CURRENT}
        if path == "/api/sessions":
            return self.sessions
        if path == "/api/coach/summary":
            return {
                "best_changes": [{"pair": "C|G", "label": "C ↔ G", "best": 31, "date": "2026-06-01"}],
                "best_tempos": [{"exercise_id": 11, "name": "Spider", "best": 72, "date": "2026-06-01"}],
            }
        raise WoodshedError("Not found", 404)

    def post(self, path: str, body: Any) -> Any:
        self.calls.append(("POST", path, body))
        if self.refuse:
            raise WoodshedError(self.refuse, 400)
        song = next((s for s in SONGS if s["id"] == body.get("song_id")), None)
        return {
            "id": 99,
            **{k: v for k, v in body.items() if k not in ("song_id", "tempos")},
            "song": song and {k: song[k] for k in ("id", "title", "artist")},
            "tempos": [{**t, "name": ALL_EXERCISES[t["exercise_id"]]} for t in body.get("tempos", [])],
        }


def text(result: Any) -> str:
    return result.content[0].text


def data(result: Any) -> Any:
    assert not result.is_error, text(result)
    return json.loads(text(result))


async def call(fake: FakeWoodshed, tool: str, args: dict[str, Any], *, writes: str = "log") -> Any:
    async with Client(server.build_server(writes, fake, TZ)) as c:
        return await c.call_tool(tool, args)


def today() -> str:
    return dt.datetime.now(ZoneInfo(TZ)).date().isoformat()


# --- settings -----------------------------------------------------------------------------
def test_write_level(caplog):
    assert server.write_level({}) == "none"
    assert server.write_level({"WOODSHED_MCP_WRITES": ""}) == "none"
    assert server.write_level({"WOODSHED_MCP_WRITES": " LOG "}) == "log"
    with caplog.at_level(logging.WARNING):
        assert server.write_level({"WOODSHED_MCP_WRITES": "everything"}) == "none"
    assert "unknown WOODSHED_MCP_WRITES 'everything'" in caplog.text


def test_woodshed_url():
    assert server.woodshed_url({}) == "http://127.0.0.1:8484"
    assert server.woodshed_url({"PORT": "9000"}) == "http://127.0.0.1:9000"
    assert server.woodshed_url({"PORT": "9000", "WOODSHED_URL": "http://192.0.2.10:8484/"}) == "http://192.0.2.10:8484"


def test_today_in():
    assert server.today_in(TZ) == today()
    assert server.today_in(None) == dt.date.today().isoformat()
    assert server.today_in("") == dt.date.today().isoformat()


def test_today_in_an_unknown_zone_is_the_system_date(caplog):
    with caplog.at_level(logging.WARNING):
        assert server.today_in("Mars/Olympus_Mons") == dt.date.today().isoformat()
        assert server.today_in("../../etc/passwd") == dt.date.today().isoformat()
    assert "unknown WOODSHED_TZ" in caplog.text


# --- the tool list ------------------------------------------------------------------------
@pytest.mark.anyio
@pytest.mark.parametrize(
    ("writes", "tools"),
    [
        ("none", {"get_songs", "get_recent_practice", "get_latest_lesson"}),
        ("log", {"get_songs", "get_recent_practice", "get_latest_lesson", "log_practice"}),
        ("everything", {"get_songs", "get_recent_practice", "get_latest_lesson"}),  # unknown: none
    ],
)
async def test_write_level_decides_the_tools(writes, tools):
    listed = await server.build_server(writes, FakeWoodshed(), TZ).list_tools()
    assert {t.name for t in listed} == tools


@pytest.mark.anyio
async def test_each_tool_has_its_tier():
    mcp = server.build_server("log", FakeWoodshed(), TZ)
    tiers = {}
    for listed in await mcp.list_tools():
        spec = remote.tier_of(mcp._tool_manager.get_tool(listed.name).fn)
        assert spec is not None, f"{listed.name} has no @tier"
        assert spec.confirm is None
        tiers[listed.name] = spec.tier
    assert tiers == {
        "get_songs": "read",
        "get_recent_practice": "read",
        "get_latest_lesson": "read",
        "log_practice": "everyday",
    }


@pytest.mark.anyio
async def test_descriptions_say_nothing_can_be_edited_or_deleted():
    listed = {t.name: t for t in await server.build_server("log", FakeWoodshed(), TZ).list_tools()}
    log = listed["log_practice"]
    assert "edit" in log.description and "delete" in log.description
    assert log.annotations.read_only_hint is False and log.annotations.destructive_hint is False
    for name in ("get_songs", "get_recent_practice", "get_latest_lesson"):
        assert listed[name].annotations.read_only_hint is True
    schema = log.input_schema
    assert schema["required"] == ["minutes"]
    assert (schema["properties"]["minutes"]["minimum"], schema["properties"]["minutes"]["maximum"]) == (1, 600)


# --- reads --------------------------------------------------------------------------------
@pytest.mark.anyio
async def test_get_songs_passes_filters_and_returns_the_summary_shape():
    fake = FakeWoodshed()
    songs = data(await call(fake, "get_songs", {"status": "learning", "track": "open chords"}, writes="none"))
    assert fake.calls == [("GET", "/api/songs", {"status": "learning", "track": "open chords"})]
    assert songs["count"] == len(SONGS)
    assert set(songs["songs"][0]) == {
        "id",
        "title",
        "artist",
        "status",
        "tracks",
        "styles",
        "chords",
        "tab_url",
        "notes",
    }


@pytest.mark.anyio
async def test_get_songs_refuses_an_unknown_status():
    fake = FakeWoodshed()
    result = await call(fake, "get_songs", {"status": "practicing"}, writes="none")
    assert result.is_error
    assert fake.calls == []


@pytest.mark.anyio
async def test_get_recent_practice_totals_and_bests():
    sessions = [
        {"id": 3, "date": today(), "minutes": 20, "song": None, "changes": [], "tempos": []},
        {"id": 2, "date": today(), "minutes": 10, "song": None, "changes": [], "tempos": []},
        {"id": 1, "date": "2026-01-01", "minutes": 15, "song": None, "changes": [], "tempos": []},
    ]
    fake = FakeWoodshed(sessions=sessions)
    out = data(await call(fake, "get_recent_practice", {"days": 7}, writes="none"))
    since = (dt.date.fromisoformat(today()) - dt.timedelta(days=6)).isoformat()
    assert ("GET", "/api/sessions", {"since": since, "limit": 500}) in fake.calls
    assert out["since"] == since and out["today"] == today()
    assert out["totals"] == {"minutes": 45, "sessions": 3, "days_practiced": 2}
    assert out["sessions"] == sessions
    assert out["best_changes"][0]["pair"] == "C|G"
    assert out["best_tempos"][0]["best"] == 72


@pytest.mark.anyio
async def test_get_recent_practice_refuses_a_window_out_of_range():
    for days in (0, 400):
        fake = FakeWoodshed()
        assert (await call(fake, "get_recent_practice", {"days": days}, writes="none")).is_error
        assert fake.calls == []


@pytest.mark.anyio
async def test_get_latest_lesson():
    out = data(await call(FakeWoodshed(), "get_latest_lesson", {}, writes="none"))
    assert out == {"lesson": LESSON, "current_exercises": CURRENT}


# --- log_practice: what it posts ----------------------------------------------------------
@pytest.mark.anyio
async def test_log_practice_by_title_in_another_case():
    fake = FakeWoodshed()
    out = data(await call(fake, "log_practice", {"minutes": 25, "song": "zombie", "notes": "Felt good"}))
    assert fake.posts == [
        (
            "/api/sessions",
            {
                "date": today(),
                "minutes": 25,
                "song_id": 1,
                "notes": "Felt good",
                "source": "mcp",
                "changes": [],
                "tempos": [],
            },
        )
    ]
    assert out["song"]["title"] == "Zombie"


@pytest.mark.anyio
async def test_log_practice_by_partial_title_and_by_id():
    fake = FakeWoodshed()
    data(await call(fake, "log_practice", {"minutes": 5, "song": "wicked"}))
    data(await call(fake, "log_practice", {"minutes": 5, "song": 4}))
    assert [body["song_id"] for _, body in fake.posts] == [5, 4]


@pytest.mark.anyio
async def test_log_practice_without_a_date_uses_today_in_the_zone():
    fake = FakeWoodshed()
    data(await call(fake, "log_practice", {"minutes": 10}))
    [(_, body)] = fake.posts
    assert body["date"] == server.today_in(TZ) == today()
    assert body["source"] == "mcp"
    assert "song_id" not in body


@pytest.mark.anyio
async def test_log_practice_changes_and_tempos_by_exercise_name_and_id():
    fake = FakeWoodshed()
    args = {
        "minutes": 30,
        "date": "2026-06-03",
        "changes": [{"chord_a": "G", "chord_b": "C", "count": 31}],
        "tempos": [
            {"exercise": "spider", "bpm": 64},
            {"exercise": 12, "bpm": 80},
            {"exercise": "chromatic", "bpm": 90},
        ],
    }
    data(await call(fake, "log_practice", args))
    [(_, body)] = fake.posts
    assert body["date"] == "2026-06-03"
    assert body["changes"] == [{"chord_a": "G", "chord_b": "C", "count": 31}]
    assert body["tempos"] == [
        {"exercise_id": 11, "bpm": 64},
        {"exercise_id": 12, "bpm": 80},
        {"exercise_id": 12, "bpm": 90},
    ]


# --- log_practice: loose input is refused with suggestions, and nothing is posted -------------
async def refused(args: dict[str, Any], fake: FakeWoodshed | None = None) -> str:
    fake = fake or FakeWoodshed()
    result = await call(fake, "log_practice", args)
    assert result.is_error, text(result)
    assert fake.posts == []
    return text(result)


@pytest.mark.anyio
async def test_an_ambiguous_title_lists_every_match():
    message = await refused({"minutes": 10, "song": "the"})
    assert "'The General'" in message and "'The Story'" in message
    assert "(id 2)" in message and "(id 3)" in message
    assert "nothing was logged" in message.lower()


@pytest.mark.anyio
async def test_an_unknown_title_suggests_the_closest():
    message = await refused({"minutes": 10, "song": "Zomby"})
    assert "'Zombie'" in message
    assert "nothing was logged" in message.lower()


@pytest.mark.anyio
async def test_an_unknown_song_id_is_refused():
    message = await refused({"minutes": 10, "song": 42})
    assert "42" in message and "get_songs" in message


@pytest.mark.anyio
async def test_a_tempo_for_an_exercise_that_is_not_current_is_refused():
    message = await refused({"minutes": 10, "tempos": [{"exercise": "Trill", "bpm": 60}]})
    assert "'Spider'" in message and "'Chromatic run'" in message
    message = await refused({"minutes": 10, "tempos": [{"exercise": 13, "bpm": 60}]})
    assert "'Spider'" in message


@pytest.mark.anyio
@pytest.mark.parametrize("date", ["2026-02-30", "2026-13-01", "26-01-01", "yesterday", "2026-1-5"])
async def test_a_malformed_date_is_refused(date):
    fake = FakeWoodshed()
    message = await refused({"minutes": 10, "date": date}, fake)
    assert "2026-01-31" in message  # what would work
    assert fake.calls == []  # not even a lookup


@pytest.mark.anyio
async def test_a_date_after_tomorrow_is_refused():
    later = (dt.date.fromisoformat(today()) + dt.timedelta(days=2)).isoformat()
    message = await refused({"minutes": 10, "date": later})
    assert "tomorrow" in message
    tomorrow = (dt.date.fromisoformat(today()) + dt.timedelta(days=1)).isoformat()
    fake = FakeWoodshed()
    data(await call(fake, "log_practice", {"minutes": 10, "date": tomorrow}))
    assert len(fake.posts) == 1


@pytest.mark.anyio
@pytest.mark.parametrize("minutes", [0, -5, 601])
async def test_minutes_out_of_range_are_refused(minutes):
    fake = FakeWoodshed()
    message = await refused({"minutes": minutes}, fake)
    assert "equal to 1" in message or "equal to 600" in message  # what would work
    assert fake.calls == []


@pytest.mark.anyio
async def test_a_count_or_bpm_out_of_range_is_refused():
    await refused({"minutes": 10, "changes": [{"chord_a": "G", "chord_b": "C", "count": 301}]})
    await refused({"minutes": 10, "tempos": [{"exercise": "Spider", "bpm": 10}]})


@pytest.mark.anyio
async def test_the_apps_refusal_is_passed_on():
    fake = FakeWoodshed(refuse="changes[0].chord_b: not a chord")
    result = await call(
        fake, "log_practice", {"minutes": 10, "changes": [{"chord_a": "G", "chord_b": "Q", "count": 3}]}
    )
    assert result.is_error
    assert "changes[0].chord_b: not a chord" in text(result)
    assert "nothing was logged" in text(result).lower()
