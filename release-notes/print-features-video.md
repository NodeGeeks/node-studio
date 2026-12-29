# Theme, supports, infill, and hollowing — video notes

Tuesday, December 29, 2026 (Pacific).

Spoken notes for a short walkthrough of the print features now on main. First open still asks **Print**, **Mill**, or **Laser**. Print then asks **Filament** or **Resin**. Then pick the brand and the model. Filament and resin stay separate. Filament uses a nozzle. Resin has no nozzle and does not use filament wall rules. The assistant is still Meshy. The window title is still NodeStudio.

This work is on [main](https://github.com/NodeGeeks/node-studio) from pull requests 31, 32, 33, 34, and 35. No new release was published. The current download is the [latest NodeStudio release](https://github.com/NodeGeeks/node-studio/releases/tag/latest). These print features are not in that published installer.

Read the written notes in `release-notes/print-features.md` for the same feature set.

## Open

Show the first-run screen. Say: NodeStudio asks Print, Mill, or Laser. Theme is already on this screen: Light, Dark, or System default.

Pick Print, then Filament, then a brand and a model. A Bambu Lab P1S is a clear filament example. Say: the assistant on the right is Meshy.

## Theme

On the first-run screen, open **Theme**. Choose Light, then Dark, then System default.

After the job opens, show Theme in the header. Switch Light and Dark. Say: the first-run screen, the job window, the 3D bed, and the layer preview follow that choice. System default follows this computer, including when the operating system theme changes. The choice is saved.

## Filament supports

Stay on the filament job. Show **Filament supports**. Turn Supports on. Show Grid, Snug, and Tree. Show spacing, overhang, and thickness.

Say: thickness follows the nozzle. These supports are filament beads.

Slice. Show cyan supports apart from the lime model toolpath, on the bed and in the layer preview.

## Filament infill

Show **Infill**. Set density. Pick Gyroid, then Grid, then Custom and type a pattern name.

Say: presets are Quarter Cubic, Gyroid, Cubic, Octet, Tri-Hexagon, Concentric, Cross, Grid, Cubic Subdivision, Cross 3D, and Triangle. Density and pattern stay on this filament printer.

Slice again. Show the layer preview drawing the walls and the infill. If supports are on, keep the cyan support lines apart from that infill.

## Resin supports

Change job to Resin. Pick a brand and a model. An Elegoo Saturn 4 Ultra is a clear resin example.

Say: resin has no nozzle. The nozzle field stays hidden.

Show **Resin supports**. Style is Light, Medium, or Heavy. Show tip penetration, base size, thickness, and spacing. Say: those sizes are resin millimetres.

Click **Generate supports**. Show pillars on the vat. If two supports are present, draw one support by hand between them.

Slice. Show the resin mask, including those supports. The filament toolpath is not drawn.

## Resin hollowing

Stay on the resin job. Show **Hollow**. Leave it Off and slice solid if that helps the comparison. Turn Hollow On. Show shell thickness, drain holes, hole diameter, and Lattice.

Say: shell thickness uses the XY pixel and the layer height. Drain holes open the bottom wall. The lattice is a resin strut grid inside the cavity.

Slice. Walk the layer slider. Show the shell, the drain holes, and the lattice in the mask when those are on. Export SL1 writes that same hollow result into the resin file.

## Close

Show the live showcase and the live tutorial only if the cut needs the public pages. Both already describe filament infill. Download links on those pages point at the latest NodeStudio release.

Say: these print features are on main. The published installer is still the latest NodeStudio release. No new GitHub Release was published for this walkthrough.

## Left out

Do not show a version name on the download. Do not publish a GitHub Release, create a version tag, or move the latest tag. AWS deploy stays with Aaron.
