# Third-party components and licences / Сторонні компоненти й ліцензії

Checked 29.11.2026. Details (authors, checksums, how each file was obtained and changed) are in
[docs/assets.md](docs/assets.md).

## Included in this repository

| Component | Files | Source | Licence |
|---|---|---|---|
| three.js 0.170.0 (core + OrbitControls, RoundedBoxGeometry, RoomEnvironment, RGBELoader) | `static/vendor/three/` | npm `three@0.170.0` (SHA-512 checked by `scripts/fetch_vendor.py`) | MIT — full text in `static/vendor/three/LICENSE` |
| Textures "Rough Linen", "Velour Velvet", "Wool Boucle" (colormass, Rico Cilliers) | `static/assets/polyhaven/` | https://polyhaven.com (MD5 in `static/assets/polyhaven/manifest.json`) | CC0 1.0 |
| Textures "Oak Veneer 01", "European Walnut Veneer 04" (Jenelle van Heerden) | `static/assets/polyhaven/` | https://polyhaven.com | CC0 1.0 |
| HDRI "Studio Small 09" (Sergej Majboroda) | `static/assets/polyhaven/studio_small_09/` | https://polyhaven.com/a/studio_small_09 | CC0 1.0 |
| 512 px copies of the textures above | `static/assets/polyhaven-512/` | downscaled from the CC0 originals | CC0 1.0 (derived) |
| Room test photos (crops of HDRI "Small Empty Room 1", Sergej Majboroda) | `tests/browser/fixtures/room-demo*.jpg` | https://polyhaven.com/a/small_empty_room_1 | CC0 1.0 |

The Poly Haven files are unchanged originals; their embedded metadata (processing paths of the
Poly Haven author) comes from Poly Haven.

## Installed with pip (not included in the repository)

| Package | Version | Licence |
|---|---|---|
| Flask | 3.1.3 | BSD-3-Clause |
| Werkzeug | 3.1.9 | BSD-3-Clause |
| Jinja2 | 3.1.6 | BSD-3-Clause |
| MarkupSafe | 3.0.4 | BSD-3-Clause |
| itsdangerous | 2.2.0 | BSD-3-Clause |
| click | 8.5.1 | BSD-3-Clause |
| blinker | 1.9.0 | MIT |
| colorama | 0.4.6 | BSD-3-Clause |
| waitress | 3.0.2 | ZPL 2.1 |
| pytest, pluggy, iniconfig (tests only) | 9.2.0, 1.7.0, 2.3.1 | MIT |
| packaging (tests only) | 26.3 | Apache-2.0 OR BSD-2-Clause |
| Pygments (tests only) | 2.21.0 | BSD-2-Clause |

## Made in this project

- 3D models of all 18 products: procedural models generated in code (`static/js/viewer/`) and
  the GLB models `static/models/forma-corner/*.glb`, `static/models/forma-one/*.glb`, exported
  from Blender scenes built from the project's own models.
- Procedural materials (chenille, microfiber, leather, stone, bouclé loops), the 3D studio
  surroundings (`static/js/viewer/studio.js`).
- Catalogue previews `static/img/renders/forma-*.webp`, material close-ups
  `static/img/renders/home-mat-*.webp`, fabric and finish swatches `static/img/swatches/`.
- `static/img/favicon.svg`, README screenshots `docs/images/`.
- No third-party fonts: system fonts only.

## Generated with AI — rights to be confirmed by the owner

- Home page hero picture `static/img/home/forma-hero-living-room*.webp`: supplied by the project
  owner and created with an AI image tool (the site says so). Which tool was used and its terms
  of use are not recorded in the repository. Confirm that the tool's terms allow publishing the
  image in a public repository before pushing.

## Licence of the project's own code

Not chosen yet: the repository has no `LICENSE` file for its own code.
