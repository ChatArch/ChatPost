"""Offline video handoff tests. Do not open a browser or hit the creator site."""

import hashlib
import json

import pytest
from click.testing import CliRunner

from chatpost.bilibili import CHUNK
from chatpost.cli import main


def invoke(*args, exit_code=0):
    result = CliRunner().invoke(main, ["bilibili", *map(str, args), "--output", "json", "-I"])
    assert result.exit_code == exit_code, (result.output, result.exception)
    return json.loads(result.output)["items"]


def source(tmp_path, **changes):
    (tmp_path / "cut.mp4").write_bytes(b"\x00\x00\x00\x20ftypisom" + b"v" * CHUNK)
    (tmp_path / "poster.jpeg").write_bytes(b"\xff\xd8\xff\xe0image")
    data = dict(video="cut.mp4", title="试片", category="动画", description="A\nB",
                cover="poster.jpeg", tags=["小剧场", "日语"], ai=True)
    data.update(changes)
    spec = tmp_path / "source.json"
    spec.write_text(json.dumps(data), encoding="utf-8")
    return spec


def test_package_and_resume(tmp_path):
    spec = source(tmp_path)
    output = tmp_path / "deliveries"
    args = ("prepare", spec, "--out", output)
    assert invoke(*args, "--dry-run")[0]["status"] == "PLANNED"
    assert not output.exists()
    first, second = invoke("prepare", spec, spec, "--out", output)
    assert (first["status"], second["status"]) == ("PREPARED", "REUSED")
    bundle, = output.iterdir()
    assert {p.name for p in bundle.iterdir()} == {"post.json", "video.mp4", "cover.jpg"}
    packet = (bundle / "post.json").read_text(encoding="utf-8")
    assert "cut.mp4" not in packet and str(tmp_path) not in packet
    data = json.loads(packet)
    assert data["notify"] == "keep" and data["collection"] == ""
    assert data["title"] == "试片" and data["tags"] == ["小剧场", "日语"]
    b = (bundle / "video.mp4").read_bytes()
    assert first["video_sha256"] == hashlib.sha256(b).hexdigest()
    assert data["files"]["video"]["chunks"] == [
        hashlib.sha256(segment).hexdigest() for segment in (b[:CHUNK], b[CHUNK:])
    ]
    assert invoke("check", bundle)[0]["status"] == "VERIFIED"
    source(tmp_path, title="edited")
    assert "different metadata" in invoke(*args, exit_code=1)[0]["error"]
    assert (bundle / "post.json").read_text(encoding="utf-8") == packet
    (bundle / "video.mp4").write_bytes(b[:-1]+b"x")
    assert invoke("check", bundle, exit_code=1)[0]["status"] == "ERROR"
    assert invoke(*args, exit_code=1)[0]["status"] == "ERROR"


@pytest.mark.parametrize("bad", [
    {"title": " "}, {"title": "a" * 81}, {"ai": 1}, {"tags": ["同人", " 同人"]},
    {"description": "x" * 2001}, {"tags": []}, {"tags": ["x"] * 11},
    {"notify": "publish"}, {"access_token": "never-echo-this"}, {"video": "poster.jpeg"},
    {"cover": "cut.mp4"}, {"video": "missing.mp4"}, {"category": "x\x00"},
])
def test_refuse_bad_source(tmp_path, bad):
    out = tmp_path/"out"
    result = invoke("prepare", source(tmp_path, **bad), "--out", out, exit_code=1)
    assert result[0]["status"] == "ERROR" and "never-echo-this" not in str(result)
    assert not out.exists()


def test_errors_do_not_block_other_items(tmp_path):
    out = tmp_path/"out"
    spec = source(tmp_path, cover=None, notify="off", ai=False)
    invalid = tmp_path/"bad.json"
    invalid.write_text('{"title":"a","title":"b"}')
    rows = invoke("prepare", invalid, spec, "--out", out, exit_code=1)
    assert [r["status"] for r in rows] == ["ERROR", "PREPARED"]
    bundle, = out.iterdir()
    manifest = bundle/"post.json"
    payload = json.loads(manifest.read_bytes())
    assert payload["files"]["cover"] is None and payload["notify"] == "off"
    (bundle/"unexpected").write_bytes(b"test")
    assert invoke("check", bundle, exit_code=1)[0]["status"] == "ERROR"
    payload["files"]["video"]["name"] = "../cut.mp4"
    manifest.write_text(json.dumps(payload))
    assert "filename" in invoke("check", bundle, exit_code=1)[0]["error"]


def test_reject_links(tmp_path):
    spec = source(tmp_path, video="link.mp4")
    (tmp_path / "link.mp4").symlink_to("cut.mp4")
    assert "regular file" in invoke("prepare", spec, "--out", tmp_path/"out", exit_code=1)[0]["error"]


def test_export_helper(tmp_path):
    folder = tmp_path / "helper"
    assert invoke("extension", folder)[0]["status"] == "EXPORTED"
    info = json.loads((folder/"manifest.json").read_bytes())
    assert info["manifest_version"] == 3
    assert set(info["permissions"]) == {"activeTab", "scripting"}
    assert not info.get("host_permissions") and not info.get("content_scripts")
    assert (folder / info["background"]["service_worker"]).is_file()
    assert invoke("extension", folder, exit_code=1)[0]["status"] == "ERROR"


def test_reject_audio_only_m4a_header(tmp_path):
    spec = source(tmp_path)
    (tmp_path / "cut.mp4").write_bytes(b"\x00\x00\x00\x20ftypM4A " + bytes(32))
    assert "header" in invoke("prepare", spec, "--out", tmp_path/"out", exit_code=1)[0]["error"]
