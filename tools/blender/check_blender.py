"""Forma Studio - Blender connection check.

Run in background mode (no window, no scene changes, nothing is saved):

  "C:\\Program Files\\Blender Foundation\\Blender 5.3\\blender.exe" --background --factory-startup --python tools\\blender\\check_blender.py

--factory-startup ignores user preferences and add-ons, so the check does not
depend on anything installed in Blender. Exit code 0 = OK.
"""
import sys

import bpy

print(f"FORMA_BLENDER_VERSION {bpy.app.version_string}")
print(f"FORMA_BLENDER_PYTHON {sys.version.split()[0]}")
print(f"FORMA_BLENDER_BACKGROUND {bpy.app.background}")
print("FORMA_BLENDER_OK")
