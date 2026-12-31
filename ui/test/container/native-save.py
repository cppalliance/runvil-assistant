"""Inspect/activate only the native Save dialog for our disposable destination."""
import json
import sys
from pathlib import PurePosixPath

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi  # noqa: E402


def descendants(node, depth=0):
    if depth > 10:
        return
    yield node
    for index in range(min(node.get_child_count(), 100)):
        child = node.get_child_at_index(index)
        if child is not None:
            yield from descendants(child, depth + 1)


mode, destination = sys.argv[1:3]
assert mode in ("inspect-save", "accept-save", "inspect-replace", "accept-replace")
path = PurePosixPath(destination)
assert path.name == "saved-copy.md" and path.parent.parent == PurePosixPath("/work")
assert path.parent.name.startswith("profile-"), "Only the harness-owned destination is accepted"
replacing = mode.endswith("replace")
expected_button = "Replace" if replacing else "Save"
desktop = Atspi.get_desktop(0)
for index in range(desktop.get_child_count()):
    app = desktop.get_child_at_index(index)
    for dialog in descendants(app):
        if replacing and dialog.get_role_name() not in ("dialog", "alert"):
            continue
        if not replacing and dialog.get_name() != "Save a text copy":
            continue
        if not dialog.get_state_set().contains(Atspi.StateType.SHOWING):
            continue
        nodes = list(descendants(dialog))
        labels = [node.get_name() or "" for node in nodes]
        content = "\n".join(labels)
        if replacing:
            if path.name not in content:
                continue
        else:
            values = [Atspi.Text.get_text(node, 0, -1) for node in nodes
                      if "Text" in node.get_interfaces()]
            if destination not in values:
                continue
        buttons = [node for node in nodes if node.get_role_name() == "push button"
                   and (node.get_name() or "").replace("_", "") == expected_button]
        if len(buttons) != 1:
            continue
        button = buttons[0]
        assert "Action" in button.get_interfaces() and Atspi.Action.get_n_actions(button) > 0
        print(json.dumps({"dialog": dialog.get_name(), "labels": labels,
                          "destination": destination, "button": expected_button}), flush=True)
        if mode.startswith("inspect"):
            sys.exit(0)
        if not Atspi.Action.do_action(button, 0):
            raise RuntimeError("Native dialog action failed")
        sys.exit(0)
sys.exit(3)
