#!/usr/bin/env python3
"""Project-local firmware tools. No global Arduino/PlatformIO installation needed."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import venv

ROOT = Path(__file__).resolve().parent
VENV = ROOT / ".venv"
BIN = VENV / ("Scripts" if os.name == "nt" else "bin")
PYTHON = BIN / ("python.exe" if os.name == "nt" else "python")


def run(args):
    subprocess.run([str(arg) for arg in args], cwd=ROOT, check=True,
                   env={**os.environ, "PLATFORMIO_CORE_DIR": str(ROOT / ".pio-core")})


def setup():
    if not PYTHON.exists():
        venv.EnvBuilder(with_pip=True).create(VENV)
    if subprocess.run([str(PYTHON), "-m", "platformio", "--version"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode:
        run([PYTHON, "-m", "pip", "install", "platformio==6.1.18"])


def export():
    build = ROOT / ".pio/build/sticks3"
    destination = ROOT / "releases/v1.4.0"
    destination.mkdir(parents=True, exist_ok=True)
    manifest = {"version": "1.4.0", "board": "M5Stack StickS3", "files": {}}
    images = {
        "firmware.bin": (build / "firmware.bin", "0x10000"),
        "bootloader.bin": (build / "bootloader.bin", "0x0000"),
        "partitions.bin": (build / "partitions.bin", "0x8000"),
        "boot_app0.bin": (ROOT / ".pio-core/packages/framework-arduinoespressif32/tools/partitions/boot_app0.bin", "0xe000"),
    }
    for filename, (source, offset) in images.items():
        shutil.copy2(source, destination / filename)
        manifest["files"][filename] = {"sha256": hashlib.sha256(source.read_bytes()).hexdigest(), "bytes": source.stat().st_size, "offset": offset}
    (destination / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print("Build artifacts:", destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["setup", "build", "devices", "upload", "monitor"])
    parser.add_argument("--port", help="Serial port, e.g. /dev/cu.usbmodem101")
    args = parser.parse_args()
    if args.action in ("upload", "monitor") and not args.port:
        parser.error("upload/monitor requires --port; use devices to identify the StickS3")
    setup()
    pio = [PYTHON, "-m", "platformio"]
    if args.action == "setup":
        print("PlatformIO ready. Next: python3 manage.py build")
    elif args.action == "devices":
        run(pio + ["device", "list"])
    elif args.action == "monitor":
        run(pio + ["device", "monitor", "--port", args.port, "--baud", "115200"])
    else:
        command = pio + ["run", "-e", "sticks3"]
        if args.action == "upload":
            command += ["--target", "upload", "--upload-port", args.port]
        run(command)
        export()


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(error.returncode)
