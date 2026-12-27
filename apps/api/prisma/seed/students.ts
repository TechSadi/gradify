/**
 * The 38 students of the closed Quiz 3 session. The first ten are the ones in the mockup, with
 * its scores, times and violations. The others complete its average (71%) and median (73%).
 */

export interface DemoStudent {
  name: string;
  /** Out of 15. */
  score: number;
  /** Seconds after 14:00. */
  startSec: number;
  durationSec: number;
  timeUp?: boolean;
  /** Violations. */
  flags?: { type: 'tab_hidden' | 'fullscreen_exit'; atSec: number; durationSec: number }[];
  /** Other monitoring events, never counted in `violationCount`. */
  events?: {
    type: 'multiple_devices' | 'fullscreen_unsupported' | 'paste_blocked';
    atSec: number;
  }[];
}

/** The teacher pressed Start at 14:00:40, which fits every time in the mockup. */
export const SESSION_START_SEC = 40;

const clock = (minutes: number, seconds = 0) => minutes * 60 + seconds;

const NAMED: DemoStudent[] = [
  {
    name: 'Aminata Diallo',
    score: 13,
    startSec: clock(1),
    durationSec: clock(11, 28),
    flags: [
      { type: 'tab_hidden', atSec: clock(5), durationSec: 9 },
      { type: 'fullscreen_exit', atSec: clock(9), durationSec: 4 },
    ],
  },
  { name: 'Moussa Diop', score: 14, startSec: clock(0, 40), durationSec: clock(12, 50) },
  { name: 'Fatou Sow', score: 15, startSec: clock(2), durationSec: clock(13, 2) },
  {
    name: 'Ibrahima Ndiaye',
    score: 9,
    startSec: clock(1),
    durationSec: clock(14, 10),
    flags: [
      { type: 'tab_hidden', atSec: clock(6), durationSec: 41 },
      { type: 'tab_hidden', atSec: clock(8), durationSec: 72 },
      { type: 'fullscreen_exit', atSec: clock(11), durationSec: 22 },
    ],
    // Not in the mockup: another device, and a run of pastes the timeline groups.
    events: [
      { type: 'multiple_devices', atSec: clock(7) },
      { type: 'paste_blocked', atSec: clock(12, 5) },
      { type: 'paste_blocked', atSec: clock(12, 20) },
      { type: 'paste_blocked', atSec: clock(13) },
      { type: 'paste_blocked', atSec: clock(14, 10) },
    ],
  },
  { name: 'Awa Ba', score: 11, startSec: clock(0, 40), durationSec: clock(15), timeUp: true },
  { name: 'Cheikh Thiam', score: 12, startSec: clock(3), durationSec: clock(11, 41) },
  {
    name: 'Mariama Faye',
    score: 13,
    startSec: clock(1),
    durationSec: clock(12, 5),
    flags: [{ type: 'fullscreen_exit', atSec: clock(4), durationSec: 6 }],
  },
  { name: 'Ousmane Gueye', score: 10, startSec: clock(0, 40), durationSec: clock(10, 19) },
  {
    name: 'Khady Lo',
    score: 14,
    startSec: clock(2),
    durationSec: clock(13, 33),
    // An iPhone, say: no flags, so the lists show "No full screen".
    events: [{ type: 'fullscreen_unsupported', atSec: clock(2, 1) }],
  },
  { name: 'Pape Mbaye', score: 8, startSec: clock(4, 40), durationSec: clock(11), timeUp: true },
];

const OTHERS: [name: string, score: number][] = [
  ['Ndeye Cissé', 13],
  ['Abdoulaye Sarr', 13],
  ['Sokhna Mbacké', 13],
  ['Mamadou Kane', 12],
  ['Astou Seck', 12],
  ['Babacar Fall', 12],
  ['Coumba Diouf', 12],
  ['El Hadji Sy', 12],
  ['Dieynaba Barry', 12],
  ['Modou Niang', 12],
  ['Rokhaya Wade', 12],
  ['Alioune Camara', 11],
  ['Bineta Sall', 11],
  ['Lamine Touré', 11],
  ['Adama Dieng', 11],
  ['Yacine Samb', 11],
  ['Serigne Mboup', 10],
  ['Marième Diagne', 10],
  ['Malick Badji', 10],
  ['Oumou Baldé', 10],
  ['Assane Ndour', 10],
  ['Penda Kébé', 10],
  ['Souleymane Bâ', 9],
  ['Aïssatou Sané', 9],
  ['Tidiane Guissé', 9],
  ['Maïmouna Keita', 4],
  ['Demba Coly', 3],
  ['Seynabou Tall', 2],
];

export const STUDENTS: DemoStudent[] = [
  ...NAMED,
  ...OTHERS.map(([name, score], index) => ({
    name,
    score,
    startSec: SESSION_START_SEC,
    // Between 12:10 and 14:33.
    durationSec: clock(12, 10) + ((index * 53) % 144),
  })),
];
