# Theme, supports, infill, and hollowing

Tuesday, December 29, 2026 (Pacific).

NodeStudio now has a Light, Dark, or System default theme, filament supports, resin supports, filament infill, and resin hollowing. First open still asks **Print**, **Mill**, or **Laser**. Print then asks **Filament** or **Resin**. Then pick the brand and the model. Filament and resin stay separate. Filament uses a nozzle. Resin has no nozzle and does not use filament wall rules. The assistant is still Meshy. The window title is still NodeStudio.

This work is on [main](https://github.com/NodeGeeks/node-studio) from [pull request 31](https://github.com/NodeGeeks/node-studio/pull/31), [pull request 32](https://github.com/NodeGeeks/node-studio/pull/32), [pull request 33](https://github.com/NodeGeeks/node-studio/pull/33), [pull request 34](https://github.com/NodeGeeks/node-studio/pull/34), and [pull request 35](https://github.com/NodeGeeks/node-studio/pull/35). No new release was published. The current download is the [latest NodeStudio release](https://github.com/NodeGeeks/node-studio/releases/tag/latest). Theme, filament supports, resin supports, filament infill, and resin hollowing are not in that published installer.

## Theme

**Theme** sits on the first-run screen and in the job window header. Choose **Light**, **Dark**, or **System default**. The choice is saved with the rest of the window in `machine-state.json`.

Light, Dark, and System default all paint the first-run screen, the job window, the 3D bed, and the layer preview. System default follows this computer, including when the operating system theme changes.

## Filament supports

Filament jobs can turn supports on or off. Style is **Grid**, **Snug**, or **Tree**. Spacing, overhang threshold, and thickness follow the nozzle. Thickness is a filament bead. Overhang is degrees from vertical, the same angle the overhang view uses. These supports are filament beads. They are not resin tips.

If `orca-slicer` or `prusa-slicer` is on `PATH`, Slice passes those support settings to that CLI where it accepts them. If neither binary is installed, the window says so and shows a local slice plan, including filament supports when they are on.

The preview draws those supports in cyan, apart from the lime model toolpath. The layer preview uses the same two colors. Support beads use the nozzle width and the layer height.

## Filament infill

Filament jobs set infill density, a preset pattern, or a custom pattern. Density starts at 15%. The default pattern is Grid.

Presets are Quarter Cubic, Gyroid, Cubic, Octet, Tri-Hexagon, Concentric, Cross, Grid, Cubic Subdivision, Cross 3D, and Triangle. Custom takes a typed pattern name.

If OrcaSlicer or PrusaSlicer is on `PATH`, Slice passes that density and pattern. OrcaSlicer gets `--sparse-infill-density` and `--sparse-infill-pattern`. PrusaSlicer gets `--fill-density` and `--fill-pattern`. If neither binary is installed, the local slice plan uses the same density and pattern.

After Slice, the FDM layer preview draws the walls and the infill. Filament supports, when on, stay labeled apart from that infill.

Resin jobs do not use filament infill.

## Resin supports

**Generate supports** on a resin job places MSLA pillars under overhangs and islands. Style is **Light**, **Medium**, or **Heavy**. Tip penetration is how far the tip enters the model. Base size, thickness, and spacing are resin millimetres. They do not use nozzle diameter or filament wall rules.

Bridges join nearby supports. A support can also be drawn by hand between two existing supports. The vat draws those supports, and Slice paints them into the resin mask.

Filament supports stay on the filament path.

## Resin hollowing

**Hollow** on an MSLA profile is Off or On. Off slices the model solid. On leaves a resin shell. Shell thickness uses the XY pixel and the layer height. Drain holes open the bottom wall. An optional resin lattice can fill the cavity. That lattice is a resin strut grid. It is not a filament infill pattern.

The layer preview and **Export SL1** show the hollow shell, the drain holes, and the lattice when those are on. The filament toolpath is not drawn.

## Showcase and tutorial

The live showcase at [https://nodegeeks.github.io/node-studio/](https://nodegeeks.github.io/node-studio/) describes Light, Dark, or System default, filament infill, filament supports, resin supports, and resin hollowing. Download links point at the latest NodeStudio release.

The live tutorial at [https://nodegeeks.github.io/node-studio/tutorial.html](https://nodegeeks.github.io/node-studio/tutorial.html) walks through the same theme, infill, filament supports, resin supports, and hollowing. Download links point at the latest NodeStudio release.

README.md on main describes the same controls. Those three files already name filament infill. This note does not change that wording.

## Download

Desktop installers are on the [latest NodeStudio release](https://github.com/NodeGeeks/node-studio/releases/tag/latest):

- Windows: [latest NodeStudio release](https://github.com/NodeGeeks/node-studio/releases/tag/latest)
- Mac Apple silicon: [latest NodeStudio release](https://github.com/NodeGeeks/node-studio/releases/tag/latest)
- Mac Intel: [latest NodeStudio release](https://github.com/NodeGeeks/node-studio/releases/tag/latest)
- Linux: [latest NodeStudio release](https://github.com/NodeGeeks/node-studio/releases/tag/latest)

That published installer still uses the earlier print window. Theme, filament supports, resin supports, filament infill, and resin hollowing stay on main until a later tagged release.

## Left out

AWS deploy is unchanged. Aaron still deploys the stack himself. No GitHub Release was published for this change. No version tag was created. The latest tag was not moved.
