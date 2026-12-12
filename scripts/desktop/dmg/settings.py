# dmgbuild settings for the Mac DMG (the owner, 2026-12-12: a friendlier install window, "nothing fancy").
# The release job (.github/workflows/windows.yml, step «DMG») runs
#   dmgbuild -s scripts/desktop/dmg/settings.py -D app=build/dmg/CrateMind.app CrateMind build/CrateMind-mac-arm64.dmg
# dmgbuild writes Finder's view of the volume itself (no Finder, no AppleScript) and copies the app with ditto, so its
# signature is kept. The volume name «CrateMind» and the file name stay as they were. dmgbuild runs this file without
# `__file__`, so it is run from the repository root, as the job does.
# ruff: noqa: F821  (`defines` is given by dmgbuild)
import os.path

application = defines["app"]
app_name = os.path.basename(application)

format = "UDZO"
filesystem = "HFS+"
files = [application]
symlinks = {"Applications": "/Applications"}
# The volume's own icon: the app's (Finder's title bar and the desktop show it while the DMG is open).
icon = os.path.join(application, "Contents", "Resources", "icon.icns")

# background.png and its @2x sibling (dmgbuild joins them into one HiDPI TIFF); made from background.html by
# make_background.py, 680 x 420 points. The window's height counts its title bar (28 points), and a Finder that shows
# its status and path bars (the owner's does, whatever this file says) takes 49 more: 438 leaves the 360 points the
# design stands in, and without the bars 410 show, still on the image. The arrow runs between the two icon places.
background = "scripts/desktop/dmg/background.png"
window_rect = ((200, 200), (680, 438))
icon_locations = {app_name: (180, 218), "Applications": (500, 218)}
icon_size = 128
text_size = 13
default_view = "icon-view"
show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False
show_icon_preview = False
arrange_by = None
label_pos = "bottom"
