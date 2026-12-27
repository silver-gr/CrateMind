"""Text that names no encoding is UTF-8 on a Mac and the PC's old code page on Windows (1253, 1252).

The app writes its files in UTF-8, so a bare `read_text()` works in every test here and fails on a PC at the first
Greek letter. This names each such call, because the backend's tests run on a Mac only."""
import ast
from pathlib import Path

APP = Path(__file__).resolve().parents[1] / "app"
MAC_ONLY = {"services/tag_writer.py"}  # its one text pipe is `ps`, which Windows does not have


def bare_text_calls(tree):
    for call in ast.walk(tree):
        if not isinstance(call, ast.Call):
            continue
        keywords = {keyword.arg: keyword.value for keyword in call.keywords}
        if "encoding" in keywords:
            continue
        builtin, name = isinstance(call.func, ast.Name), getattr(call.func, "attr", getattr(call.func, "id", ""))
        # The mode, where it is written out: open(p, "w"), p.open("w"), NamedTemporaryFile(mode="w"), os.fdopen(fd, "w").
        modes = [node.value for node in [*call.args, keywords.get("mode")] if isinstance(node, ast.Constant)
                 and isinstance(node.value, str) and node.value and set(node.value) <= set("rwaxbt+")]
        text_mode = any("b" not in mode for mode in modes) or (name == "open" and builtin and len(call.args) == 1 and not modes)
        pipe = any(isinstance(keywords.get(key), ast.Constant) and keywords[key].value is True for key in ("text", "universal_newlines"))
        if (name in {"read_text", "write_text"} or pipe
                or (name in {"open", "fdopen", "NamedTemporaryFile"} and text_mode)):
            yield call.lineno


def test_every_text_file_and_text_pipe_of_the_app_names_its_encoding():
    bare = [f"{path.relative_to(APP)}:{line}" for path in sorted(APP.rglob("*.py"))
            if path.relative_to(APP).as_posix() not in MAC_ONLY
            for line in bare_text_calls(ast.parse(path.read_text(encoding="utf-8")))]
    assert bare == []
