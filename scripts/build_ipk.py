#!/usr/bin/env python3
"""Build an architecture-independent OpenWrt .ipk using Python's standard library."""
import gzip
import hashlib
import io
import os
from pathlib import Path
import re
import tarfile

PROJECT = Path(__file__).resolve().parents[1]
makefile = (PROJECT / "Makefile").read_text(encoding="utf-8")
version = re.search(r"^PKG_VERSION:=(.+)$", makefile, re.M).group(1).strip()
release = re.search(r"^PKG_RELEASE:=(.+)$", makefile, re.M).group(1).strip()
epoch = int(os.environ.get("SOURCE_DATE_EPOCH", "0"))


def archive(entries):
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w", format=tarfile.USTAR_FORMAT) as tar:
        directories = set()
        for name, content, mode in entries:
            parent = Path(name).parent
            while parent.as_posix() != ".":
                directories.add(parent.as_posix())
                parent = parent.parent
        for directory in sorted(directories):
            info = tarfile.TarInfo("./" + directory + "/")
            info.type, info.mode, info.mtime = tarfile.DIRTYPE, 0o755, epoch
            info.uname = info.gname = "root"
            tar.addfile(info)
        for name, content, mode in entries:
            info = tarfile.TarInfo("./" + name)
            info.size, info.mode, info.mtime = len(content), mode, epoch
            info.uname = info.gname = "root"
            tar.addfile(info, io.BytesIO(content))
    return gzip.compress(stream.getvalue(), mtime=epoch)


data = []
for source_dir, prefix in [("root", ""), ("htdocs", "www/")]:
    source = PROJECT / source_dir
    for path in sorted(source.rglob("*")):
        if not path.is_file():
            continue
        name = prefix + path.relative_to(source).as_posix()
        content = path.read_text(encoding="utf-8").replace("\r\n", "\n").encode("utf-8")
        mode = 0o755 if name.startswith(("etc/init.d/", "usr/libexec/")) else 0o644
        data.append((name, content, mode))

control = f"""Package: luci-app-traffic-history
Version: {version}-{release}
Architecture: all
Maintainer: luci-app-traffic-history contributors
Section: luci
Priority: optional
Depends: luci-base, rpcd-mod-file, vnstat2
Installed-Size: {sum(len(content) for _, content, _ in data)}
Description: Persistent daily uplink traffic history with charts and additive CSV import/export
""".encode()
postinst = b'#!/bin/sh\n[ -n "$IPKG_INSTROOT" ] && exit 0\nexec /usr/libexec/traffic-history-install\n'
prerm = b'#!/bin/sh\n[ -n "$IPKG_INSTROOT" ] && exit 0\nif /etc/init.d/traffic_history running; then\n\t/etc/init.d/traffic_history stop\nfi\n/etc/init.d/traffic_history disable\nexit 0\n'
control_tar = archive([
    ("control", control, 0o644), ("postinst", postinst, 0o755),
    ("prerm", prerm, 0o755),
    ("conffiles", b"/etc/config/traffic_history\n/etc/traffic-history/vnstat.conf\n", 0o644),
])
package = archive([
    ("debian-binary", b"2.0\n", 0o644),
    ("data.tar.gz", archive(data), 0o644),
    ("control.tar.gz", control_tar, 0o644),
])
output = PROJECT / "release"
output.mkdir(exist_ok=True)
target = output / f"luci-app-traffic-history_{version}-{release}_all.ipk"
target.write_bytes(package)
checksum = hashlib.sha256(package).hexdigest()
target.with_suffix(target.suffix + ".sha256").write_text(f"{checksum}  {target.name}\n", encoding="ascii")
print(f"Built {target.name}: {len(package)} bytes, {len(data)} installed files")
print(f"SHA256 {checksum}")
