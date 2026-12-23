# Halifax Intersection Operations Explorer

An animated, signalized, top-down view of a real Halifax turning-movement count.
Phase 1 covers **Main Avenue × Dunbrack Street**, counted 18 December 2024.

## Run it

Open `index.html` in a browser. There is no build step, server or internet connection needed, and it works as-is on GitHub Pages.

`preview.html` is the same thing in one file, for sharing. Do not edit it; rebuild it from the folder:

```
node tools/build_preview.js
```

## What is real and what is not

| From the count | Modelled |
|---|---|
| Vehicles per movement, per 15 minutes | When each vehicle arrives within its 15 minutes |
| People on each crosswalk, per 15 minutes | Lane choice, speeds, gaps, vehicle type, walking direction |
| Count date and hours | Signal timing |

- **Scale is 1:1.** One car is drawn per counted vehicle, one dot per counted crosswalk user, in real time at 1×.
- **Cars already on the road when an interval opens are extra.** A hidden 170-second run-in at the same arrival rates fills the road first.
- **In the busiest intervals some cars are still queued off screen when the 15 minutes end.** They carry into the next interval.
- **9 U-turns are not drawn** (of 12,867 vehicles). They are included in the on-screen vehicle totals.
- Queues and delays come from the assumed signal timing. Do not quote them as findings about the real intersection.

## What to edit where

| To change | Edit |
|---|---|
| Speeds, gaps, driver behaviour, canvas colours, view size | `js/config.js` |
| Counts, lanes, signal phases and seconds, on-screen notes for a place | `js/data.js` |
| Road shape, lane positions, vehicle paths | `js/geometry.js` |
| Signals, arrivals, car-following, yielding, pedestrians | `js/sim.js` |
| How anything on the canvas looks | `js/render.js` |
| Buttons, slider, readouts, playback loop | `js/main.js` |
| Page layout and page colours | `css/styles.css` |

Movement colours appear in both `config.js` and `styles.css`. Change both.

### Repeatable screenshots

Traffic is seeded, so the same address always gives the same picture:

```
index.html?interval=16&at=45&paused=1        16:00 interval, 45 s in, paused
index.html?interval=16&at=45&paused=1&seed=7 same counts, different arrivals
```

## Check it after any change

```
node tools/check_rules.js          all 24 intervals, a few minutes
node tools/check_rules.js 16 17    just 16:00 and 16:15
```

It plays the simulation without a browser. It fails if bodies overlap, a car enters on red, a stopped car moves, a car stops on a crosswalk or touches a walker, a car leaves its lane, or a counted vehicle goes missing. It also prints average delays, which is how the signal timing was chosen.

Result for this version: all 24 intervals pass. Tightest lane clearance is 0.74 m.

## How the traffic logic works

- **Car-following:** Improved Intelligent Driver Model, with limited jerk and a reaction delay when a queue starts to move.
- **Seeing other cars:** each driver reacts to any vehicle whose body is on their path, whatever its movement. There is no screen-space nudging.
- **Gates:** each path has a stop line, and Main Avenue lefts have a second waiting point inside the box. A closed gate acts like a parked car.
- **Amber (dilemma zone):** a driver goes on only if stopping would need more than 2.7 m/s² of braking.
- **Permissive left (gap acceptance):** goes only if every oncoming through or right-turning car would arrive at least 0.8 s after the turn is finished, and the crosswalk is clear. One car waits in the box and clears on amber. A driver who is held up after deciding to go looks again.
- **Right on red:** full stop at the line first, then a 6-second gap. Set `rules.rightOnRed` to `false` if the intersection is signed against it.
- **Pedestrians:** start on the walk signal only. Turning cars yield to them.

## Where this departs from the brief

| Brief | Built | Why |
|---|---|---|
| 1 car ≈ 20 vehicles | 1 car = 1 vehicle, real time | At 1:20 only about 3 cars arrive per signal cycle, so the road looks empty. Speeding arrivals up would break the match with the signals. Agreed with the project owner. |
| Dunbrack left 12 s, through 28 s, Main 24 s | 8 s, 24 s, 40 s (87 s cycle) | 24 s on Main cannot serve the counted volume. At 16:00 it leaves 81 cars still queued off screen after 15 minutes; the new split leaves none. |
| 40/30 km/h (§3) or 50/40 km/h (§13) | 50 km/h Dunbrack, 40 km/h Main | The two sections conflict. §13 is marked as the core requirement. |
| 6.5 px per metre, about 920 × 580 | 168 × 102 m window, scaled to the page | The smaller view fits only 4 or 5 queued cars per Dunbrack lane. |
| Signal durations in `CONFIG` | Phase plan in `data.js`; amber, all-red and walk in `CONFIG` | Phases belong to one intersection, and adding one has to be a data-only change. |
| Dashed lines between all lanes | Solid line beside the left-turn bays | Usual marking for a turn bay. |
| U-turns optional | Not drawn | From the left lane to the curb lane needs about a 4 m radius, tighter than a car can turn. |
| Right on red optional | On, with a full stop | Legal in Nova Scotia unless signed. |
| Small-caps label | Small uppercase | Small caps render unevenly when the system font lacks them. |
| Fixed folder contents | Added `tools/` | Holds the preview builder and the rule checker. |

Also added: a coloured bar at each stop line showing that lane's signal, and crosswalks that brighten while people may be on them.

## Confirm before publishing

1. **Lane layout.** Lanes follow the brief and have not been checked against imagery or a site visit. Bay lengths (22 m Dunbrack, 45 m Main), the median width and the corner radii are assumptions.
2. **Right on red.** Check whether any approach is signed "no right on red".
3. **HRM open-data licence.** Check the terms and add the required attribution.
4. **Signals against the count.** HRM announced fully protected Dunbrack lefts for 28 February 2026, after this count. The page says so. The phasing in place on the count day is not known here.

## Adding an intersection

Add one entry to `INTERSECTIONS` in `js/data.js`; the comment at the top of that file lists every field. Open it with `index.html?id=your-id`. The rule checker reads the first entry in the array, so move the new one to the top while testing.

This was tried with an invented junction with no turn bays and no median. Geometry, markings, signals and page all followed from the data. Known limits:

- Separate right-turn lanes, slip lanes, skewed approaches and T-junctions are not supported.
- Shared left/through lanes work, but on a small box a left-turner occasionally stops on the crosswalk. Run the checker before publishing one.
- Through lanes must equal exit lanes on each road.

## Next phases

- **Switcher:** `Simulation.create` and `Renderer.create` hold no global state, so two can run at once. That also covers the later side-by-side comparison.
- **Stats panel:** calculate from `intervals[].counts`, never from cars on screen.
- **Bayers × Connaught (24TM690) and Windsor × Almon (26TM185):** verify lanes first.
