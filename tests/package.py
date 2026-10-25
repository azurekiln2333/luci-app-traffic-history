import io
from pathlib import Path
import tarfile
import json

project = Path(__file__).resolve().parents[1]
package = sorted((project / "release").glob("*.ipk"))[-1]
with tarfile.open(package, "r:gz") as outer:
    assert outer.extractfile("./debian-binary").read() == b"2.0\n"
    with tarfile.open(fileobj=io.BytesIO(outer.extractfile("./data.tar.gz").read()), mode="r:gz") as data:
        files = {m.name: m for m in data.getmembers() if m.isfile()}
        assert files["./etc/init.d/traffic_history"].mode == 0o755
        assert files["./usr/libexec/traffic-history-json"].mode == 0o755
        assert files["./usr/libexec/traffic-history-import"].mode == 0o755
        assert "./usr/share/traffic-history/import.awk" in files
        acl = json.loads(data.extractfile("./usr/share/rpcd/acl.d/luci-app-traffic-history.json").read())
        permissions = acl["luci-app-traffic-history"]
        assert permissions["write"]["file"] == {"/usr/libexec/traffic-history-import": ["exec"]}
        assert "/usr/libexec/traffic-history-import" not in permissions["read"]["file"]
        assert not any(name.endswith((".tsv", ".db", ".bak")) for name in files)
        for name, member in files.items():
            content = data.extractfile(member).read()
            assert b"\r\n" not in content, name
            if name.endswith(".json"):
                json.loads(content)
        assert "./www/luci-static/resources/view/status/traffic_history.js" in files
    with tarfile.open(fileobj=io.BytesIO(outer.extractfile("./control.tar.gz").read()), mode="r:gz") as control:
        assert control.getmember("./postinst").mode == 0o755
        assert b"vnstat2" in control.extractfile("./control").read()
        assert b"/etc/traffic-history/vnstat.conf" in control.extractfile("./conffiles").read()
print("Package layout, dependencies, JSON, executable modes, and LF checks passed")
