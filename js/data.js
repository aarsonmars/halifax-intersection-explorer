/*
 * data.js
 * Purpose: everything specific to one intersection: lanes, counts, signal plan.
 * Exports (global): INTERSECTIONS
 *
 * lat/lng locate the intersection on the picker map (js/map.js).
 * Adding an intersection means adding one entry to this array. The geometry,
 * simulation and drawing code all read from it.
 *
 * roads.vertical / roads.horizontal
 *   approachLanes  lanes at the stop line, inner to curb. Allowed tokens:
 *                  "L" (left-only bay; repeat for dual lefts, e.g. ["L","L","T"]),
 *                  "T", "R" (right-only lane), "TR", "LT", "LTR", and "BUS"
 *                  (bus-only lane: drawn with a diamond marking, no vehicle
 *                  paths, general traffic never uses it). Lanes mirror both
 *                  directions unless approachLanesByDirection overrides one
 *                  approach, e.g. { EB: [...], WB: [...] } (exit lanes can
 *                  likewise differ via exitLanesByDirection).
 *   exitLanes      receiving lanes; may differ from the number of non-"L"
 *                  approach lanes. Receiving lanes align with the
 *                  through-capable lanes ("T"-bearing lanes plus "BUS"), so
 *                  through traffic keeps its line, a right-only lane merges
 *                  into the outermost receiving lane, and any extra
 *                  receiving lane sits by the median.
 *   median         { width } of the raised median, or null for a painted centreline
 *   leftBay        { length, taper } of the left-turn bay
 *
 * intervals[].counts[approach] = [right, through, left, u_turn, crosswalk users]
 *   per 15 minutes, in the order of `approaches`. The last column is
 *   pedestrians + bicycles on the crosswalk of that approach's own leg.
 *
 * signalPlan.phases run in order, each followed by amber and all-red
 *   (CONFIG.signal). `go` = protected or unopposed movements, `yield` =
 *   permissive lefts, `walk` = legs whose crosswalk is running (N/E/S/W),
 *   `note` = the line shown in the signal panel. signalPlan.note is shown at
 *   the foot of the page.
 */
const INTERSECTIONS = [
  {
    id: 'main-dunbrack',
    lat: 44.652727, lng: -63.649771, // HRM Traffic Studies index point
    name: 'Main Avenue \u00d7 Dunbrack Street',
    roads: {
      vertical: {
        name: 'Dunbrack Street',
        shortName: 'Dunbrack St',          // used on phones
        speedKmh: 50,
        approachLanes: ['L', 'T', 'TR'],
        exitLanes: 2,
        median: { width: 4.8 },
        leftBay: { length: 22, taper: 20 }
      },
      horizontal: {
        name: 'Main Avenue',
        shortName: 'Main Ave',
        speedKmh: 40,
        approachLanes: ['L', 'TR'],
        exitLanes: 1,
        median: null,
        leftBay: { length: 45, taper: 22 }
      }
    },
    countDate: '18 December 2024',
    sourceFile: '24TM858.pdf',
    sourceName: 'Halifax Regional Municipality open data, Miovision turning-movement count',

    // Illustrative timing. The phase ORDER and the protected Dunbrack lefts
    // follow HRM's change of 28 February 2026; the seconds are our assumption.
    signalPlan: {
      note: 'It uses the fully protected Dunbrack left turns that HRM introduced on 28 February 2026, after this count was taken.',
      startPhase: 'dunbrack-through',    // phase showing when an interval opens
      phases: [
        { id: 'dunbrack-left', name: 'Dunbrack left arrow', green: 8,
          go: ['NB.L', 'SB.L'], yield: [], walk: [],
          note: 'Lefts only, on the arrow. Few cars use it: Dunbrack\u2019s lefts are light all day.' },
        { id: 'dunbrack-through', name: 'Dunbrack through', green: 24,
          go: ['NB.T', 'NB.R', 'SB.T', 'SB.R'], yield: [], walk: ['E', 'W'],
          note: 'Dunbrack lefts held on red. Turning cars yield to people crossing Main.' },
        { id: 'main', name: 'Main Avenue', green: 40,
          go: ['EB.T', 'EB.R', 'WB.T', 'WB.R'], yield: ['EB.L', 'WB.L'], walk: ['N', 'S'],
          note: 'Main lefts wait in the box for a gap, then clear on amber.' }
      ]
    },

    approaches: ["Southbound Dunbrack St", "Westbound Main Ave", "Northbound Dunbrack St", "Eastbound Main Ave"],
    approachKeys: ['SB', 'WB', 'NB', 'EB'],
    intervals: [
      {"start": "07:00", "period": "AM", "counts": [[15, 52, 5, 0, 1], [6, 29, 30, 0, 3], [54, 52, 5, 0, 3], [6, 49, 16, 0, 4]]},
      {"start": "07:15", "period": "AM", "counts": [[18, 60, 7, 0, 0], [1, 40, 25, 0, 2], [82, 58, 4, 0, 0], [15, 77, 19, 0, 1]]},
      {"start": "07:30", "period": "AM", "counts": [[16, 72, 5, 0, 5], [5, 39, 30, 0, 9], [92, 65, 0, 0, 2], [16, 67, 22, 0, 4]]},
      {"start": "07:45", "period": "AM", "counts": [[28, 89, 5, 0, 40], [5, 65, 29, 0, 48], [66, 67, 2, 0, 27], [15, 107, 15, 0, 7]]},
      {"start": "08:00", "period": "AM", "counts": [[26, 76, 6, 0, 17], [3, 73, 40, 0, 38], [50, 80, 2, 0, 28], [10, 94, 19, 0, 14]]},
      {"start": "08:15", "period": "AM", "counts": [[23, 94, 6, 0, 13], [6, 73, 32, 0, 14], [48, 104, 4, 0, 14], [11, 85, 20, 0, 9]]},
      {"start": "08:30", "period": "AM", "counts": [[18, 91, 8, 0, 6], [3, 68, 30, 0, 4], [45, 102, 5, 0, 3], [18, 54, 20, 0, 2]]},
      {"start": "08:45", "period": "AM", "counts": [[27, 85, 4, 0, 3], [7, 77, 38, 0, 2], [39, 103, 3, 0, 0], [16, 53, 33, 0, 2]]},
      {"start": "11:00", "period": "Midday", "counts": [[45, 77, 9, 0, 1], [7, 55, 31, 0, 12], [28, 109, 6, 0, 1], [7, 47, 38, 0, 1]]},
      {"start": "11:15", "period": "Midday", "counts": [[39, 101, 8, 0, 4], [6, 65, 36, 0, 51], [25, 103, 3, 1, 2], [7, 59, 34, 0, 0]]},
      {"start": "11:30", "period": "Midday", "counts": [[42, 89, 6, 0, 6], [11, 70, 40, 1, 3], [30, 96, 3, 1, 7], [6, 55, 41, 0, 3]]},
      {"start": "11:45", "period": "Midday", "counts": [[46, 94, 6, 0, 1], [13, 68, 33, 0, 1], [37, 124, 4, 0, 11], [7, 54, 49, 0, 4]]},
      {"start": "12:00", "period": "Midday", "counts": [[35, 88, 4, 0, 8], [13, 65, 31, 0, 17], [21, 98, 9, 0, 7], [14, 68, 54, 0, 8]]},
      {"start": "12:15", "period": "Midday", "counts": [[31, 106, 5, 0, 5], [13, 68, 28, 0, 5], [48, 122, 17, 0, 3], [7, 58, 37, 0, 2]]},
      {"start": "12:30", "period": "Midday", "counts": [[44, 91, 5, 0, 2], [12, 71, 41, 0, 4], [26, 97, 7, 0, 9], [9, 68, 49, 0, 0]]},
      {"start": "12:45", "period": "Midday", "counts": [[41, 83, 9, 0, 3], [12, 73, 32, 0, 3], [21, 147, 5, 0, 2], [9, 70, 41, 0, 0]]},
      {"start": "16:00", "period": "PM", "counts": [[50, 135, 5, 0, 8], [12, 83, 67, 0, 2], [44, 143, 9, 0, 4], [9, 76, 60, 0, 3]]},
      {"start": "16:15", "period": "PM", "counts": [[40, 113, 10, 0, 10], [6, 85, 65, 0, 15], [53, 136, 8, 0, 4], [13, 74, 60, 0, 9]]},
      {"start": "16:30", "period": "PM", "counts": [[39, 123, 5, 0, 8], [9, 81, 72, 0, 4], [35, 111, 11, 0, 5], [23, 64, 48, 0, 3]]},
      {"start": "16:45", "period": "PM", "counts": [[45, 104, 6, 1, 10], [14, 96, 49, 0, 11], [47, 141, 8, 0, 3], [16, 83, 67, 0, 0]]},
      {"start": "17:00", "period": "PM", "counts": [[49, 106, 4, 1, 8], [6, 81, 66, 0, 10], [58, 122, 4, 0, 6], [15, 67, 67, 0, 0]]},
      {"start": "17:15", "period": "PM", "counts": [[35, 111, 1, 2, 6], [11, 91, 75, 0, 4], [50, 142, 9, 1, 4], [12, 78, 71, 0, 3]]},
      {"start": "17:30", "period": "PM", "counts": [[52, 114, 5, 0, 1], [3, 74, 47, 0, 1], [52, 144, 7, 1, 3], [14, 75, 56, 0, 2]]},
      {"start": "17:45", "period": "PM", "counts": [[34, 111, 2, 0, 14], [9, 69, 36, 0, 8], [47, 138, 9, 0, 8], [6, 74, 45, 0, 5]]}
    ]
  },
  {
    id: 'bayers-connaught',
    lat: 44.652244, lng: -63.614979, // HRM Traffic Studies index point
    name: 'Bayers Road \u00d7 Connaught Avenue',
    roads: {
      vertical: {
        name: 'Connaught Avenue',
        shortName: 'Connaught Ave',
        speedKmh: 50,
        // Dual left-turn lanes: confirmed on Google Maps 23 Dec 2026 for the
        // NB approach (227 lefts/15 min in the PM peak needs two lanes).
        // Three NB approach lanes in reality (L, L, through+right), not
        // four: corrected 23 Dec 2026 after Sagar flagged the extra
        // through lane. SB approach (traffic from the north) has NO left
        // turn (Sagar, 23 Dec 2026, clarifying "from north" — NB dual
        // lefts remain, they are the biggest movement). SB lefts are
        // ~2/day in the count; SB is right-dominant (16:00 PM: right 116,
        // through 59 per 15 min). Satellite north leg shows two queued
        // SB columns and no channelized slip lane/island, arrows not
        // legible. SB lanes are a separate through lane + separate
        // right lane, T + R (Sagar, 23 Dec 2026: "it should be t and
        // r", correcting our inferred T + TR). Right-dominant SB
        // volumes support a separate R lane (116 right vs 59 through
        // at 16:00 PM).
        approachLanes: ['L', 'L', 'TR'],
        approachLanesByDirection: { SB: ['T', 'R'] },
        exitLanes: 2,
        median: { width: 4.8 },
        leftBay: { length: 45, taper: 22 }
      },
      horizontal: {
        name: 'Bayers Road',
        shortName: 'Bayers Rd',
        speedKmh: 50,
        // Separate channelized right-turn lane (triangular island) on the
        // EB approach, confirmed by Sagar's satellite crop 23 Dec 2026.
        // Crop shows two queued lanes at the stop line plus the slip lane,
        // so one general through lane (EB through ~400 veh/h in the PM
        // peak), not L, T, T, R. Between the through lane and the right
        // lane is a bus lane with a diamond marking, also pointed out by
        // Sagar from the same crop 23 Dec 2026: L, T, BUS, R. The count
        // has no vehicle-classification split, so no buses are animated
        // and no bus volumes are invented; the bus lane is drawn (diamond
        // marking) but stays empty, and general traffic never uses it.
        // WB approach has only 2 lanes, no left turn, and no bus lane
        // (Sagar, 23 Dec 2026, correcting our mirrored EB layout from a
        // crop of our screenshot). Consistent with the count: WB lefts
        // 5/day, rights ~1/15 min and through 88/15 min in the PM peak.
        // Modelled as through + through/right.
        approachLanes: ['L', 'T', 'BUS', 'R'],
        approachLanesByDirection: { WB: ['T', 'TR'] },
        exitLanes: 2,
        median: { width: 4.8 },
        leftBay: { length: 40, taper: 22 }
      }
    },
    countDate: '22 October 2024',
    sourceFile: '24TM690.pdf',
    sourceName: 'Halifax Regional Municipality open data, Miovision turning-movement count',

    // Illustrative timing, not the city's. Lefts are protected because the
    // NB Connaught left (7,865/day) and EB Bayers left (3,758/day) cannot
    // turn permissively against these through volumes. SB Connaught and
    // WB Bayers lefts are effectively prohibited in the count (2 and 5/day).
    signalPlan: {
      note: 'Timing is illustrative. Protected lefts are inferred from the counted volumes; the real phasing was not verified.',
      startPhase: 'bayers-through',
      // Lead-left phasing (changed 23 Dec 2026): the first version ran NB and
      // EB lefts together, but lefts from adjacent approaches cross each
      // other in the box and deadlock. Each heavy left now leads with its own
      // through traffic while the opposing approach is held. 120 s cycle,
      // greens sized to the PM volumes (NB left 848 veh/h over two lanes).
      // Note (23 Dec 2026): SB Connaught has no left turn (Sagar), so SB
      // is modelled T + TR instead of mirrored dual left bays; that
      // removed the heavy SB queueing (checker held 110 -> 27 veh at
      // 16:00, SB through delay ~271 s -> 48 s). Greens unchanged; SB
      // still runs only in the Connaught-through phase (held during the
      // NB lead), with right-on-red as elsewhere.
      phases: [
        { id: 'connaught-nb', name: 'Connaught NB left arrow + through', green: 34,
          go: ['NB.L', 'NB.T', 'NB.R'], yield: [], walk: [],
          note: 'Dual NB left lanes turn on the arrow; SB is held. This is the biggest movement at the junction.' },
        { id: 'connaught-through', name: 'Connaught Avenue through', green: 24,
          go: ['NB.T', 'NB.R', 'SB.T', 'SB.R'], yield: [], walk: ['E', 'W'],
          note: 'Connaught through and right turns, including the heavy SB right onto Bayers westbound.' },
        { id: 'bayers-eb', name: 'Bayers EB left arrow + through', green: 20,
          go: ['EB.L', 'EB.T', 'EB.R'], yield: [], walk: [],
          note: 'EB lefts turn on the arrow with EB through traffic; WB is held.' },
        { id: 'bayers-through', name: 'Bayers Road through', green: 22,
          go: ['EB.T', 'EB.R', 'WB.T', 'WB.R'], yield: [], walk: ['N', 'S'],
          note: 'Bayers through traffic, including the heavy EB right turn onto Connaught southbound.' }
      ]
    },

    approaches: ["Southbound Connaught Ave", "Westbound Bayers Rd", "Northbound Connaught Ave", "Eastbound Bayers Rd"],
    approachKeys: ['SB', 'WB', 'NB', 'EB'],
    intervals: [
      {"start": "07:00", "period": "AM", "counts": [[26, 33, 0, 0, 1], [3, 72, 0, 0, 2], [10, 73, 42, 0, 0], [186, 170, 82, 1, 3]]},
      {"start": "07:15", "period": "AM", "counts": [[49, 50, 0, 0, 3], [4, 77, 0, 0, 1], [12, 63, 80, 0, 1], [190, 165, 81, 0, 1]]},
      {"start": "07:30", "period": "AM", "counts": [[45, 41, 0, 0, 2], [7, 90, 0, 0, 2], [4, 60, 81, 0, 3], [200, 170, 68, 0, 0]]},
      {"start": "07:45", "period": "AM", "counts": [[54, 72, 0, 0, 1], [12, 94, 0, 0, 1], [11, 71, 87, 0, 1], [202, 160, 85, 0, 1]]},
      {"start": "08:00", "period": "AM", "counts": [[47, 57, 0, 0, 6], [3, 103, 0, 0, 10], [8, 65, 87, 0, 11], [211, 137, 77, 0, 5]]},
      {"start": "08:15", "period": "AM", "counts": [[56, 64, 0, 0, 1], [3, 124, 0, 0, 4], [10, 70, 115, 0, 4], [157, 142, 86, 0, 1]]},
      {"start": "08:30", "period": "AM", "counts": [[53, 64, 0, 0, 5], [2, 106, 0, 0, 7], [2, 61, 115, 0, 8], [194, 165, 73, 0, 1]]},
      {"start": "08:45", "period": "AM", "counts": [[70, 78, 0, 0, 5], [4, 108, 0, 0, 8], [12, 75, 106, 0, 9], [191, 149, 83, 0, 7]]},
      {"start": "11:00", "period": "Midday", "counts": [[62, 53, 0, 0, 5], [1, 122, 0, 0, 6], [6, 34, 121, 0, 7], [172, 105, 62, 0, 5]]},
      {"start": "11:15", "period": "Midday", "counts": [[57, 41, 0, 0, 2], [2, 142, 0, 0, 4], [6, 41, 104, 0, 9], [149, 101, 50, 1, 4]]},
      {"start": "11:30", "period": "Midday", "counts": [[76, 55, 0, 0, 3], [2, 130, 0, 0, 3], [8, 53, 114, 0, 10], [173, 122, 65, 0, 1]]},
      {"start": "11:45", "period": "Midday", "counts": [[67, 59, 0, 0, 7], [8, 153, 0, 0, 2], [12, 50, 124, 0, 6], [175, 115, 63, 0, 3]]},
      {"start": "12:00", "period": "Midday", "counts": [[74, 54, 0, 0, 2], [3, 135, 0, 0, 3], [7, 57, 106, 0, 6], [165, 91, 57, 0, 0]]},
      {"start": "12:15", "period": "Midday", "counts": [[75, 53, 0, 0, 1], [11, 135, 0, 0, 3], [5, 56, 120, 0, 6], [173, 107, 65, 0, 1]]},
      {"start": "12:30", "period": "Midday", "counts": [[63, 66, 0, 0, 5], [5, 135, 0, 0, 6], [6, 46, 106, 0, 8], [192, 109, 74, 0, 2]]},
      {"start": "12:45", "period": "Midday", "counts": [[63, 49, 0, 0, 4], [2, 138, 0, 0, 9], [8, 40, 111, 0, 6], [148, 94, 52, 0, 1]]},
      {"start": "16:00", "period": "PM", "counts": [[116, 59, 0, 0, 1], [1, 88, 0, 0, 2], [3, 54, 212, 0, 4], [127, 102, 65, 0, 4]]},
      {"start": "16:15", "period": "PM", "counts": [[106, 51, 0, 0, 13], [1, 100, 0, 0, 3], [1, 62, 215, 0, 5], [171, 112, 62, 0, 2]]},
      {"start": "16:30", "period": "PM", "counts": [[113, 53, 0, 0, 3], [2, 121, 0, 0, 2], [3, 49, 210, 0, 16], [177, 102, 34, 1, 4]]},
      {"start": "16:45", "period": "PM", "counts": [[100, 66, 0, 0, 8], [1, 125, 0, 0, 2], [5, 35, 219, 0, 6], [149, 111, 53, 0, 4]]},
      {"start": "17:00", "period": "PM", "counts": [[87, 57, 0, 0, 5], [1, 101, 0, 0, 1], [1, 53, 227, 0, 2], [136, 107, 56, 0, 4]]},
      {"start": "17:15", "period": "PM", "counts": [[98, 67, 0, 0, 5], [1, 136, 0, 0, 1], [9, 46, 206, 0, 9], [170, 110, 48, 0, 2]]},
      {"start": "17:30", "period": "PM", "counts": [[85, 52, 0, 0, 5], [3, 138, 0, 0, 5], [5, 51, 209, 0, 5], [183, 127, 48, 0, 2]]},
      {"start": "17:45", "period": "PM", "counts": [[76, 69, 0, 0, 8], [4, 156, 0, 0, 5], [2, 48, 197, 0, 6], [202, 107, 44, 0, 2]]}
    ]
  }
,
  {
    id: 'windsor-almon',
    lat: 44.654263, lng: -63.602719, // HRM Traffic Studies index point
    name: 'Windsor Street \u00d7 Almon Street',
    roads: {
      vertical: {
        name: 'Almon Street',
        shortName: 'Almon St',
        speedKmh: 40,
        // Two approach lanes each way, asymmetric, no median. Sagar
        // correction 23 Dec 2026: "almon st has L + TR and TL + R".
        // Direction assignment inferred from the count volumes (and
        // flagged for Sagar to confirm): NB Almon (NE-bound) is
        // ['L','TR'] — left 273, through 1,137, right only 100 over
        // the count, so a separate left lane and a shared through/
        // right lane. SB Almon (SW-bound) is ['LT','R'] — left 240,
        // through 926, right 656, so left shares with through and
        // the heavy right gets its own lane. PM peak same pattern
        // (NB L118/T440/R35; SB L92/T473/R287). This supersedes the
        // 23 Dec audit model of one shared ['LTR'] lane (OSM lanes=2,
        // satellite docs/windsor-almon-satellite.jpg too blurry to
        // read arrows; HRM bikeway history may have changed markings
        // since). Receiving side stays 1 exit lane each way: the
        // satellite/OSM cross-section supports one general receiving
        // lane plus bike lanes (not drawn), so each leg is 2 approach
        // lanes + 1 exit lane at the stop line. Almon runs SW-NE
        // here; the count's Southbound/Northbound are the SW-bound/
        // NE-bound approaches. Speed limit unverified (OSM has
        // none); 40 km/h assumed. Left-bay length/taper assumed.
        approachLanes: ['L', 'TR'],
        approachLanesByDirection: { SB: ['LT', 'R'] },
        exitLanes: 1,
        median: null,
        leftBay: { length: 35, taper: 20 }
      },
      horizontal: {
        name: 'Windsor Street',
        shortName: 'Windsor St',
        speedKmh: 50,
        // One shared lane each way plus painted bike lanes, no median,
        // no turn bays. Evidence (23 Dec 2026 audit): OSM ways
        // 585792616 (SE leg) and 1377256856 (NW leg) both lanes=2,
        // cycleway=lane, maxspeed=50, no turn:lanes at this junction;
        // satellite shows centreline + bike-lane lines, green bike
        // boxes, no left-turn flare on either Windsor leg. Windsor
        // runs NW-SE here; the count's Westbound/Eastbound are the
        // NW-bound/SE-bound approaches. Bike lanes are not drawn and
        // no cyclists are animated (count has no bike split; 9
        // bicycles on crosswalks are in the crosswalk column).
        // NOT yet confirmed by Sagar.
        approachLanes: ['LTR'],
        exitLanes: 1,
        median: null,
        leftBay: { length: 0, taper: 0 }
      }
    },
    countDate: '25 February 2026',
    sourceFile: '26TM185.pdf',
    sourceName: 'Halifax Regional Municipality open data, Miovision turning-movement count',

    // Illustrative timing, not the city's. Two phases with permissive
    // lefts: lefts are light (heaviest EB Windsor 353 over the count,
    // ~15/15 min in the PM peak). Windsor approaches are single shared
    // lanes, so a waiting Windsor left-turner blocks its approach;
    // Almon NB lefts wait in their own lane, SB lefts share with
    // through. Greens rebalanced 23 Dec 2026 for two-lane Almon
    // approaches: Windsor 50 s / Almon 38 s (was 42/46 in the
    // single-lane Almon model; checker held 28/19 veh at PM
    // 16:00/16:15 before, 2/3 after). HRM reports an advanced green
    // bicycle/pedestrian signal here; not modelled.
    signalPlan: {
      note: 'Timing is illustrative. Two phases with permissive left turns are assumed; the real phasing was not verified.',
      startPhase: 'windsor',
      phases: [
        { id: 'windsor', name: 'Windsor Street', green: 50,
          go: ['EB.T', 'EB.R', 'WB.T', 'WB.R'], yield: ['EB.L', 'WB.L'], walk: ['N', 'S'],
          note: 'Windsor through traffic; lefts wait in the shared lane for a gap. Windsor through is the biggest movement here.' },
        { id: 'almon', name: 'Almon Street', green: 38,
          go: ['NB.T', 'NB.R', 'SB.T', 'SB.R'], yield: ['NB.L', 'SB.L'], walk: ['E', 'W'],
          note: 'Almon through traffic, including the heavy southbound right onto Windsor. Lefts are permissive.' }
      ]
    },

    approaches: ["Southbound Almon St", "Westbound Windsor St", "Northbound Almon St", "Eastbound Windsor St"],
    approachKeys: ['SB', 'WB', 'NB', 'EB'],
    intervals: [
      {"start": "07:00", "period": "AM", "counts": [[12, 17, 5, 0, 2], [5, 50, 1, 0, 6], [1, 56, 13, 0, 3], [5, 72, 15, 0, 8]]},
      {"start": "07:15", "period": "AM", "counts": [[15, 17, 3, 0, 6], [5, 50, 0, 0, 2], [1, 65, 12, 0, 3], [2, 61, 13, 0, 8]]},
      {"start": "07:30", "period": "AM", "counts": [[19, 25, 5, 0, 6], [9, 56, 3, 0, 4], [4, 70, 10, 0, 2], [9, 89, 21, 0, 3]]},
      {"start": "07:45", "period": "AM", "counts": [[15, 25, 8, 0, 7], [11, 54, 0, 0, 3], [3, 35, 11, 0, 4], [9, 77, 13, 0, 11]]},
      {"start": "08:00", "period": "AM", "counts": [[29, 33, 14, 0, 17], [7, 58, 4, 0, 5], [14, 61, 15, 0, 4], [7, 105, 21, 0, 13]]},
      {"start": "08:15", "period": "AM", "counts": [[23, 27, 16, 0, 6], [13, 75, 1, 0, 3], [6, 66, 12, 0, 6], [2, 118, 23, 0, 7]]},
      {"start": "08:30", "period": "AM", "counts": [[19, 38, 8, 0, 4], [11, 93, 2, 0, 9], [4, 56, 4, 0, 2], [4, 106, 14, 0, 6]]},
      {"start": "08:45", "period": "AM", "counts": [[20, 23, 16, 0, 9], [4, 83, 1, 0, 4], [6, 65, 9, 0, 6], [12, 95, 22, 0, 9]]},
      {"start": "11:00", "period": "Midday", "counts": [[29, 23, 12, 0, 4], [8, 86, 2, 0, 0], [6, 25, 12, 0, 2], [5, 68, 10, 0, 5]]},
      {"start": "11:15", "period": "Midday", "counts": [[30, 32, 8, 0, 6], [12, 76, 4, 0, 1], [3, 30, 11, 0, 0], [9, 66, 21, 0, 5]]},
      {"start": "11:30", "period": "Midday", "counts": [[28, 32, 4, 0, 6], [7, 101, 1, 0, 5], [5, 22, 8, 0, 7], [4, 63, 15, 0, 7]]},
      {"start": "11:45", "period": "Midday", "counts": [[19, 33, 8, 0, 6], [17, 80, 5, 0, 7], [2, 32, 6, 0, 3], [8, 77, 10, 0, 13]]},
      {"start": "12:00", "period": "Midday", "counts": [[25, 25, 12, 0, 3], [8, 102, 4, 0, 3], [2, 23, 15, 0, 4], [4, 81, 16, 0, 8]]},
      {"start": "12:15", "period": "Midday", "counts": [[24, 30, 8, 0, 9], [10, 78, 3, 0, 4], [2, 31, 2, 0, 3], [7, 78, 17, 0, 11]]},
      {"start": "12:30", "period": "Midday", "counts": [[26, 29, 12, 0, 3], [10, 100, 1, 0, 3], [5, 30, 7, 0, 6], [6, 69, 17, 0, 10]]},
      {"start": "12:45", "period": "Midday", "counts": [[36, 44, 9, 0, 4], [13, 97, 2, 0, 2], [1, 30, 8, 0, 1], [15, 72, 20, 0, 9]]},
      {"start": "16:00", "period": "PM", "counts": [[38, 78, 10, 0, 0], [6, 117, 2, 0, 8], [3, 59, 9, 0, 5], [10, 74, 12, 0, 9]]},
      {"start": "16:15", "period": "PM", "counts": [[33, 65, 13, 0, 8], [12, 101, 5, 0, 9], [6, 59, 14, 0, 12], [12, 62, 12, 0, 10]]},
      {"start": "16:30", "period": "PM", "counts": [[48, 58, 10, 0, 10], [17, 113, 1, 0, 2], [6, 54, 16, 0, 9], [7, 67, 9, 0, 13]]},
      {"start": "16:45", "period": "PM", "counts": [[37, 55, 11, 0, 8], [13, 108, 4, 0, 11], [4, 60, 23, 0, 5], [12, 69, 11, 0, 13]]},
      {"start": "17:00", "period": "PM", "counts": [[37, 65, 13, 0, 7], [10, 111, 5, 0, 13], [5, 48, 13, 0, 11], [8, 62, 10, 0, 4]]},
      {"start": "17:15", "period": "PM", "counts": [[27, 36, 9, 0, 6], [5, 100, 4, 0, 6], [1, 46, 16, 1, 20], [10, 84, 9, 0, 7]]},
      {"start": "17:30", "period": "PM", "counts": [[44, 62, 14, 0, 7], [6, 103, 2, 0, 12], [5, 66, 12, 0, 8], [11, 53, 8, 0, 6]]},
      {"start": "17:45", "period": "PM", "counts": [[23, 54, 12, 0, 6], [10, 95, 3, 0, 11], [5, 48, 15, 0, 7], [7, 62, 14, 0, 8]]}
    ]
  }

];
