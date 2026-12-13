#!/usr/bin/env python3
"""Dependency-free structural checks for the Wallpaperz GNOME extension."""

import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def fail(message: str) -> None:
    print(f"FAIL: {message}", file=sys.stderr)
    raise SystemExit(1)


def main() -> None:
    metadata_path = ROOT / "metadata.json"
    schema_path = ROOT / "schemas" / "org.gnome.shell.extensions.wallpaperz.gschema.xml"
    installer_path = ROOT / "install.sh"
    extension_path = ROOT / "extension.js"
    prefs_path = ROOT / "prefs.js"
    license_path = ROOT / "LICENSE"

    for path in (metadata_path, schema_path, installer_path,
                 extension_path, prefs_path, license_path):
        if not path.is_file():
            fail(f"required project file is missing: {path.relative_to(ROOT)}")

    try:
        metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        fail(f"metadata.json is invalid: {error}")

    uuid = metadata.get("uuid")
    schema_id = metadata.get("settings-schema")
    if not isinstance(uuid, str) or not uuid.strip():
        fail("metadata.json must define a non-empty extension UUID")
    if not isinstance(schema_id, str) or not schema_id.strip():
        fail("metadata.json must define settings-schema")

    try:
        schema_root = ET.parse(schema_path).getroot()
    except (OSError, ET.ParseError) as error:
        fail(f"GSettings schema XML is invalid: {error}")

    schema = schema_root.find("schema")
    if schema is None:
        fail("schema XML does not contain a schema element")
    if schema.get("id") != schema_id:
        fail("metadata settings-schema does not match the GSettings schema ID")

    keys = [key.get("name") for key in schema.findall("key")]
    if not keys or any(not key for key in keys):
        fail("GSettings schema must contain named keys")
    if len(keys) != len(set(keys)):
        fail("GSettings schema contains duplicate key names")

    installer = installer_path.read_text(encoding="utf-8")
    if f'UUID="{uuid}"' not in installer:
        fail("install.sh UUID does not match metadata.json")

    print(f"PASS: metadata ({uuid})")
    print(f"PASS: GSettings schema ({schema_id}, {len(keys)} keys)")
    extension_source = extension_path.read_text(encoding="utf-8")
    prefs_source = prefs_path.read_text(encoding="utf-8")
    required_extension_markers = (
        "enumerate_children_async", "for await (const info of enumerator)",
        "load_async", "next_frame_async", "new_from_stream_async",
        "get_string('color-scheme') === 'prefer-dark'",
    )
    for marker in required_extension_markers:
        if marker not in extension_source:
            fail(f"extension.js is missing expected implementation marker: {marker}")
    if "enumerate_children_async" not in prefs_source:
        fail("prefs.js must scan wallpaper folders asynchronously")
    if ".enumerate_children(" in extension_source or ".enumerate_children(" in prefs_source:
        fail("synchronous directory enumeration must not be used")

    print("PASS: required project files and installer identity")
    print("PASS: asynchronous scan/decode and light/dark preference handling")


if __name__ == "__main__":
    main()
