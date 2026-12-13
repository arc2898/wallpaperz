# Changelog

## 1.0.1

- Move wallpaper-folder enumeration to asynchronous GIO APIs in the Shell and preferences UI.
- Avoid following directory symlinks during recursive scans and close enumerators on error paths.
- Decode images asynchronously through Glycin, with an asynchronous GdkPixbuf fallback.
- Resolve the default Pictures directory safely when the XDG special directory is unset.
- Prefer GNOME's currently displayed wallpaper when determining the cycle position, including the active light/dark variant.
- Expand the new wallpaper when a reverse-circle transition cannot load the previous image.
- Add project validation checks and a GitHub Actions validation workflow.
- Clarify HDR/ICC limitations and correct packaging instructions.
