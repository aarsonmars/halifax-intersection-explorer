/*
 * config.js
 * Purpose: every tunable number in the project, in one place.
 * Exports (global): CONFIG
 *
 * Units are metres, seconds and m/s unless a name says otherwise.
 * Things that describe one particular intersection (lanes, counts, signal
 * phase plan) live in data.js, not here.
 */
const CONFIG = {

  // --- View -----------------------------------------------------------------
  // The canvas shows a window of the world, in metres, centred on the box.
  // Pixels per metre = canvas width / (2 * halfWidth), so it is never fixed.
  view: {
    halfWidth: 84,
    halfHeight: 51,
    compactBelowPx: 700,                 // phones: show a tighter window
    compactHalfWidth: 41,
    compactHalfHeight: 45
  },

  // --- Visual scale ---------------------------------------------------------
  // 1 drawn car = 1 counted vehicle, 1 drawn walker = 1 counted pedestrian,
  // and the simulation clock runs in real time at 1x.
  scale: { vehiclesPerCar: 1, pedestriansPerDot: 1 },

  // --- Road geometry --------------------------------------------------------
  road: {
    laneWidth: 3.6,
    curbRadius: 4.5,
    sidewalkWidth: 2.4,
    crosswalkSetback: 1.0,               // curb line of crossing road -> crosswalk
    crosswalkWidth: 3.0,
    stopLineSetback: 1.2,                // crosswalk -> stop line
    medianNoseSetback: 0.9,              // stop line -> tip of the raised median
    upstreamLength: 150,                 // stop line -> where vehicles enter (off screen)
    downstreamLength: 165,               // centre of box -> where vehicles leave (off screen)
    rightTurnRadius: 6,
    leftTurnRadius: 12
  },

  // --- Vehicles -------------------------------------------------------------
  car: {
    length: 4.5,
    width: 1.8,
    frontOverhang: 0.85,
    wheelbase: 2.7
  },

  // HRM report column order. Lengths are schematic, compressed for long
  // vehicles on tight corners. Acceleration and headway factors are estimates.
  fleet: [
    { type: 'motorcycle', length: 2.3, accel: 1.08, gap: 1 },
    { type: 'car', length: 4.5, accel: 1, gap: 1 },
    { type: 'goods', length: 5.1, accel: .93, gap: 1.04 },
    { type: 'bus', length: 7.8, accel: .72, gap: 1.18 },
    { type: 'truck', length: 6.4, accel: .78, gap: 1.12 },
    { type: 'semi', length: 8.2, accel: .68, gap: 1.22 },
    { type: 'bicycle', length: 1.9, accel: .55, gap: 1 }
  ],

  // --- Driver model (Improved Intelligent Driver Model) ---------------------
  driver: {
    maxAccel: 2.0,
    comfortDecel: 2.2,
    hardestNormalDecel: 3.0,
    emergencyDecel: 5.0,
    timeHeadway: 1.15,
    stoppedGap: 2.1,                     // bumper to bumper in a queue
    lateralAccel: 2.5,                   // sets turn speed: v = sqrt(a_lat * R)
    speedVariation: 0.10,                // +/- share of the desired speed
    jerkUp: 2.6,
    jerkDown: 7.0,
    reactionMin: 0.45,                   // delay before a stopped driver moves off
    reactionMax: 0.85,
    stopLineOffset: 0.5,                 // where the bumper rests behind the line
    standstillSpeed: 0.12                // below this, with no wish to move: fully stopped
  },

  // --- Right-of-way rules ---------------------------------------------------
  rules: {
    commitDecel: 2.7,                    // dilemma zone: go on amber only if stopping needs more
    leftGapBuffer: 0.8,                  // spare seconds a permissive left wants
    pedestrianBuffer: 1.0,               // spare seconds either side of a walker
    rightOnRed: true,                    // legal in Nova Scotia unless signed
    rightOnRedStopTime: 1.0,             // full stop before looking for a gap
    rightOnRedGap: 6.0                   // seconds needed to merge
  },

  // --- Signals --------------------------------------------------------------
  signal: { amber: 3, allRed: 2, walk: 8 },

  // --- Pedestrians ----------------------------------------------------------
  pedestrian: {
    speedMin: 1.15,
    speedMax: 1.45,
    clearanceSpeed: 1.1,                 // used to time the flashing don't-walk
    radius: 0.42,
    approachLength: 11
  },

  // --- Simulation -----------------------------------------------------------
  sim: {
    dt: 1 / 60,
    intervalSeconds: 900,
    warmupDt: 1 / 20,                    // step used only for that run-in
    warmupSeconds: 170,                  // hidden run-in so the road starts populated
    seed: 20241218,
    maxFrameSeconds: 0.1                 // longest real frame we try to catch up on
  },

  // --- Colours (canvas). Page colours are CSS variables in styles.css -------
  colours: {
    ground: '#0b1c2c',
    road: '#1d3349',
    box: '#1d3349',
    sidewalk: '#33506e',
    curb: '#4a6a8a',
    median: '#2c4a3a',
    medianCurb: '#5b7a69',
    marking: 'rgba(238,246,255,.9)',
    markingSoft: 'rgba(238,246,255,.42)',
    zebra: 'rgba(238,246,255,.5)',
    centreline: '#fbbf24',
    through: '#2dd4bf',
    right: '#f59e0b',
    left: '#fb7185',
    pedestrian: '#4ade80',
    signalRed: '#f2545b',
    signalAmber: '#fbbf24',
    signalGreen: '#34d399',
    signalOff: '#22384d',
    signalCase: '#081420',
    glass: '#16283a',
    headlight: '#fff6d6',
    brakeOn: '#ff4d4d',
    brakeOff: '#7c2f36',
    indicator: '#ffb020',
    bodies: ['#cfd6dd', '#eceff2', '#9aa5b1', '#6d7a88', '#b9c2cb', '#5f7f9c', '#8c5a5a', '#7e8c7c', '#a89f8d']
  }
};
