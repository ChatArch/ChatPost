"""Generate local, content-addressed handoffs for Bilibili's creator UI."""

from __future__ import annotations

import hashlib
import json
import shutil
import tempfile
from pathlib import Path
from typing import Any

import click

SCHEMA = "chatpost.bilibili.video.v1"
CHUNK = 4 * 1024 * 1024
LIMIT = 512 * 1024
FIELDS = {"title", "description", "category", "collection", "tags", "ai", "notify"}


def _plain(path: Path) -> None:
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"Expected a regular file: {path.name}")


def _unique(pairs):
    if len(pairs) != len(dict(pairs)):
        raise ValueError("Duplicate JSON field")
    return dict(pairs)


def _load(path: Path) -> dict:
    _plain(path)
    with path.open("rb") as stream:
        data = stream.read(LIMIT + 1)
    if len(data) > LIMIT:
        raise ValueError("Manifest too large")
    result = json.loads(data.decode("utf-8-sig"), object_pairs_hook=_unique)
    if not isinstance(result, dict):
        raise ValueError("Expected a JSON object")
    return result


def _text(value: Any, key: str, length: int, required=True) -> str:
    if not isinstance(value, str):
        raise ValueError(f"Expected text for {key}")
    value = value.strip()
    if len(value) > length or (required and not value):
        raise ValueError(f"Check {key} (maximum {length} characters)")
    if any(not c.isprintable() and c != "　" and not (key == "description" and c in "\n\r\t") for c in value):
        raise ValueError(f"Control characters in {key}")
    return value


def _metadata(spec: dict) -> dict:
    tags = spec.get("tags")
    if not isinstance(tags, list) or not 1 <= len(tags) <= 10:
        raise ValueError("Supply 1–10 tags")
    tags = [_text(t, "tag", 20) for t in tags]
    if len({t.casefold() for t in tags}) != len(tags):
        raise ValueError("Duplicate tag")
    if type(spec.get("ai")) is not bool or spec.get("notify", "keep") not in ("keep", "off"):
        raise ValueError("Set ai to true or false and notify to keep or off")
    return {
        "schema": SCHEMA,
        "title": _text(spec.get("title"), "title", 80),
        "description": _text(spec.get("description", ""), "description", 2000, False),
        "category": _text(spec.get("category"), "category", 40),
        "collection": _text(spec.get("collection", ""), "collection", 80, False),
        "tags": tags,
        "ai": spec["ai"],
        "notify": spec.get("notify", "keep"),
    }


def _media(path: Path, role: str) -> dict:
    _plain(path)
    size = path.stat().st_size
    if not 0 < size <= (16 * 1024**3 if role == "video" else 10 * 1024**2):
        raise ValueError(f"Invalid {role} size")
    digest = hashlib.sha256()
    chunks = []
    with path.open("rb") as stream:
        header = stream.read(16)
        if (role == "video" and path.suffix.lower() == ".mp4" and header[4:8] == b"ftyp"
                and header[8:12] not in {b"M4A ", b"heic", b"avif", b"qt  "}):
            name = "video.mp4"
        elif role == "cover" and header.startswith(b"\x89PNG\r\n\x1a\n"):
            name = "cover.png"
        elif role == "cover" and header.startswith(b"\xff\xd8\xff"):
            name = "cover.jpg"
        else:
            raise ValueError(f"Invalid {role} header")
        stream.seek(0)
        while block := stream.read(CHUNK):
            digest.update(block)
            chunks.append(hashlib.sha256(block).hexdigest())
            if stream.tell() > size:
                raise ValueError("File changed during preparation")
        if stream.tell() != size:
            raise ValueError("File changed during preparation")
    return dict(name=name, size=size, sha256=digest.hexdigest(), chunks=chunks, chunk_size=CHUNK)


def check(folder: Path) -> dict:
    if folder.is_symlink() or not folder.is_dir():
        raise ValueError("Expected a bundle directory")
    post = _load(folder / "post.json")
    if post.get("schema") != SCHEMA or set(post) != FIELDS | {"schema", "files"}:
        raise ValueError("Unexpected handoff format")
    files = post["files"]
    if not isinstance(files, dict) or set(files) != {"video", "cover"}:
        raise ValueError("Invalid files")
    expected = _metadata(post)
    expected["files"] = {}
    names = {"post.json"}
    for role, allowed in (("video", ("video.mp4",)), ("cover", ("cover.png", "cover.jpg"))):
        rec = files[role]
        if rec is None and role == "cover":
            expected["files"][role] = None
            continue
        if not isinstance(rec, dict) or rec.get("name") not in allowed:
            raise ValueError(f"Unexpected {role} filename")
        names.add(rec["name"])
        expected["files"][role] = _media(folder / rec["name"], role)
    if expected != post or names != {p.name for p in folder.iterdir()}:
        raise ValueError("Unexpected files or an inconsistent manifest")
    return post


def _result(path: Path, post: dict, state: str) -> dict:
    return {"status": state, "path": str(path), "video_sha256": post["files"]["video"]["sha256"]}


def prepare(source: Path, parent: Path, dry_run: bool) -> dict:
    spec = _load(source)
    if set(spec) - FIELDS - {"video", "cover"}:
        raise ValueError("Unexpected fields in source")
    post = _metadata(spec)
    paths = {"video": source.parent / _text(spec.get("video"), "video", 4096)}
    if spec.get("cover") is not None:
        paths["cover"] = source.parent / _text(spec["cover"], "cover", 4096)
    post["files"] = {"cover": None}
    for role, path in paths.items():
        post["files"][role] = _media(path, role)
    dest = parent / post["files"]["video"]["sha256"][:20]
    if dest.exists() or dest.is_symlink():
        if check(dest) != post:
            raise ValueError("Existing video has different metadata; choose another output directory")
        return _result(dest, post, "REUSED")
    if dry_run:
        return _result(dest, post, "PLANNED")
    parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with tempfile.TemporaryDirectory(dir=parent) as temp:
        staged = Path(temp) / "ready"
        staged.mkdir(mode=0o700)
        for role, path in paths.items():
            shutil.copyfile(path, staged / post["files"][role]["name"])
        (staged / "post.json").write_text(
            json.dumps(post, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        if check(staged) != post:
            raise ValueError("Bundle changed while copying")
        staged.rename(dest)
    return _result(dest, post, "PREPARED")


def _batch(paths, operation, output):
    records = []
    for path in paths:
        try:
            records.append(operation(path))
        except (ValueError, OSError, RecursionError) as error:
            records.append({"status": "ERROR", "path": str(path), "error": str(error)})
    if output == "json":
        click.echo(json.dumps({"items": records}, ensure_ascii=False))
    else:
        for row in records:
            click.echo(f"{row['status']}  {row['path']}  {row.get('error', '')}".rstrip())
    if any(item["status"] == "ERROR" for item in records):
        raise click.exceptions.Exit(1)


def _common(fn):
    fn = click.option("-I", "--no-interactive", is_flag=True, expose_value=False,
                      help="No prompts; all commands are local.")(fn)
    return click.option("--output", type=click.Choice(["text", "json"]), default="text")(fn)


@click.group()
def bilibili():
    """Prepare local video bundles for the Bilibili creator page."""


@bilibili.command("prepare")
@click.argument("sources", type=click.Path(path_type=Path), nargs=-1, required=True)
@click.option("--out", required=True, type=click.Path(path_type=Path))
@click.option("--dry-run", is_flag=True, help="Validate without copying media.")
@_common
def prepare_cli(sources, out, dry_run, output):
    """Package one or more JSON specifications. Never uploads or publishes."""
    _batch(sources, lambda p: prepare(p, out, dry_run), output)


@bilibili.command("check")
@click.argument("bundles", type=click.Path(path_type=Path), nargs=-1, required=True)
@_common
def check_cli(bundles, output):
    """Validate file lists, metadata and media digests."""
    _batch(bundles, lambda p: _result(p, check(p), "VERIFIED"), output)


@bilibili.command("extension")
@click.argument("directory", type=click.Path(path_type=Path))
@_common
def extension_cli(directory, output):
    """Export the optional Chrome helper. Does not install or enable it."""
    def export(dest):
        source = Path(__file__).with_name("bili_extension")
        names = ("manifest.json", "worker.js", "core.js", "assistant.js")
        if dest.exists() or dest.is_symlink():
            raise ValueError("Select a new extension directory")
        dest.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=dest.parent) as temp:
            staged = Path(temp) / "extension"
            staged.mkdir()
            for name in names:
                shutil.copyfile(source / name, staged / name)
            staged.rename(dest)
        return {"status": "EXPORTED", "path": str(dest)}
    _batch([directory], export, output)
