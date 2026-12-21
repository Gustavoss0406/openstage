# Asset licenses

OpenStage doesn't host 3D models, textures, sounds, fonts or icons. The agent
searches open libraries with `omg assets search` and brings in what it picks
with `omg assets get`. Each file keeps its author's license. OpenStage only
offers files a game may ship, commercial games included, and writes the credit
for each one into the game's `CREDITS.md`.

| Library | What | Licenses offered | Credit needed | Account |
| --- | --- | --- | --- | --- |
| [Poly Haven](https://polyhaven.com) | Models, materials, HDRIs | CC0 | No | None |
| [ambientCG](https://ambientcg.com) | Materials, HDRIs | CC0 | No | None |
| [KayKit](https://kaylousberg.com/game-assets) | Low-poly model packs | CC0 | No | None |
| [Polyfork](https://polyfork.com) | Low-poly models in kits | CC BY 4.0 (free files only) | Yes | None |
| [Poly Pizza](https://poly.pizza) | Low-poly models | CC0 or CC BY 3.0 | For CC BY | Your free API key |
| [Sketchfab](https://sketchfab.com) | Downloadable models | CC0 or CC BY | For CC BY | Your Sketchfab token |
| [Fab](https://www.fab.com) | Models | As listed, or the Fab Standard License | As listed | You download with your Epic account |
| [Openverse](https://openverse.org) | Sounds, pictures | CC0, Public Domain Mark, CC BY | For CC BY | None |
| [Fontsource](https://fontsource.org) | Fonts | Permissive only (mostly OFL) | As the license says | None |
| [Iconify](https://iconify.design) | Icons | Permissive sets only | As the license says | None |

What's never offered: NonCommercial (NC), NoDerivatives (ND) and ShareAlike or
copyleft licenses (SA, GPL). A search with `--license cc0` keeps to CC0 and the
Public Domain Mark (Polyfork, Fab and fonts drop out), so no credit is needed.

Sketchfab and Poly Pizza are reached with your own account, under their terms.
OpenStage keeps your key on this computer with your other keys. Fab only lets
a signed-in Epic account download: you download the file there, and
`omg assets get --file` brings it in, credited.

Before you publish, check the game's `CREDITS.md`: it lists every file that
came from a library, its author and its license. Assets you make yourself, or
generate with your own model providers, follow those providers' terms.
