"""Validate application JavaScript, local document assets and production-file integrity."""
import pathlib
import subprocess
import tempfile
from html.parser import HTMLParser
from urllib.parse import unquote, urlsplit

ROOT = pathlib.Path(__file__).resolve().parent.parent
BASELINE = "1118284794bb8820bd8e517a4f0d12bee4c7da1f"


class Index(HTMLParser):
    def __init__(self):
        super().__init__()
        self.inline = []
        self.assets = set()
        self.active = None

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        path = attrs.get("src") if tag in {"script", "img", "video"} else attrs.get("href") if tag == "link" else None
        if path:
            url = urlsplit(path)
            if not url.scheme and not url.netloc and url.path:
                self.assets.add(ROOT / unquote(url.path))
        if tag == "script" and not attrs.get("src"):
            self.active = []

    def handle_data(self, data):
        if self.active is not None:
            self.active.append(data)

    def handle_endtag(self, tag):
        if tag == "script" and self.active is not None:
            self.inline.append("".join(self.active))
            self.active = None


index = Index()
index.feed((ROOT / "index.html").read_text())
for asset in sorted(index.assets):
    assert asset.is_file(), f"Missing static asset {asset.name}"
with tempfile.TemporaryDirectory() as directory:
    path = pathlib.Path(directory)
    for number, source in enumerate(index.inline):
        (path / f"inline-{number}.js").write_text(source)
    for script in [*ROOT.glob("*.js"), *path.glob("*.js"), *ROOT.glob("tests/*.js"), *ROOT.glob("tests/*.cjs")]:
        subprocess.run(["node", "--check", str(script)], check=True)
subprocess.run(
    ["git", "diff", "--exit-code", BASELINE, "--", "firebase.json", "firestore.rules", "video-backgrounds", "*.png", "*.ico"],
    cwd=ROOT,
    check=True,
)
print("PASS JavaScript syntax, local index assets and protected tracked files")
