// The playbook: what each team does, written as data so that coaches' own
// moves and policies can be added without touching the game engine.
//
// ---------------------------------------------------------------------------
// ATTACKING MOVES
// ---------------------------------------------------------------------------
// A move starts at a rollball. Players are named relative to the ruck:
//
//   R        the player who was touched and rolls the ball
//   H        the half (picks the ball up)
//   A1 A2 A3 first, second, third attacker out from the ruck on the PLAY side
//   B1 B2    first, second attacker out on the BACK (other) side
//
// A move has:
//   side   which way it is played: 'middle' (towards midfield), 'open'
//          (towards the side with more room) or 'random'
//   needs  roles that must exist for the move to be on
//   runs   the line each named role runs. One of:
//            { dx: n }               run straight, aiming n metres to the play
//                                    side of where they start (negative = back
//                                    towards the ruck)
//            { gap: [i, j] }         hit the channel between two defenders.
//                                    Defenders are counted outwards from the
//                                    ruck on the play side: 0 is the nearest,
//                                    1 the next... -1 is the first one on the
//                                    back side
//            { around: role, out: n } loop round behind `role` and straighten
//                                    up n metres outside them
//   steps  passes, in order. Each is { pass: role } plus when to release it:
//            t: seconds after getting the ball, or
//            pressure: metres - pass when a defender gets this close
//   hold   true = the last receiver just carries the ball up on their line
//          (a drive). Otherwise they play what is in front of them.

export const MOVES = {
  drive: {
    name: 'Drive',
    about: 'Settle / ruck: half finds a runner who carries straight and takes the touch.',
    side: 'middle', needs: ['A1'], hold: true,
    runs: { A1: { dx: -2 } },
    steps: [{ pass: 'A1', t: 0.15 }],
  },
  rooster: {
    name: '32 (Rooster)',
    about: 'First runner out hits the 32 channel (between the defending middle and link); the half wraps round outside for the 3-on-2.',
    side: 'random', needs: ['A1'],
    runs: { A1: { gap: [0, 1] }, H: { around: 'A1', out: 4 } },
    steps: [{ pass: 'A1', t: 0.15 }, { pass: 'H', pressure: 2.2 }],
  },
  m33: {
    name: '33',
    about: 'Runner cuts back to hit the 33 channel, between the two defenders either side of the ruck.',
    side: 'random', needs: ['A1'],
    runs: { A1: { gap: [-1, 0] } },
    steps: [{ pass: 'A1', t: 0.15 }],
  },
  wrap: {
    name: 'Wrap (loop)',
    about: 'Half passes and loops round the receiver to take the ball back on the outside.',
    side: 'open', needs: ['A1'],
    runs: { A1: { dx: 1 }, H: { around: 'A1', out: 4 } },
    steps: [{ pass: 'A1', t: 0.15 }, { pass: 'H', pressure: 2.2 }],
  },
  backdoor: {
    name: 'Backdoor',
    about: 'A player from the other side of the ruck sweeps round behind to arrive as the extra attacker outside the first receiver.',
    side: 'open', needs: ['A1', 'B1'],
    runs: { A1: { dx: 1 }, B1: { around: 'A1', out: 4.5 } },
    steps: [{ pass: 'A1', t: 0.15 }, { pass: 'B1', pressure: 2.2 }],
  },
  switch: {
    name: 'Switch',
    about: 'First receiver drags across field; the next player out cuts back underneath and takes the ball going the other way.',
    side: 'open', needs: ['A1', 'A2'],
    runs: { A1: { dx: 7 }, A2: { dx: -7 } },
    steps: [{ pass: 'A1', t: 0.15 }, { pass: 'A2', pressure: 2.2 }],
  },
};

// ---------------------------------------------------------------------------
// TEAM POLICIES
// ---------------------------------------------------------------------------
// An attacking policy says how a set of six is put together.
export const DEFAULT_ATTACK = {
  // Work the ball back to the middle of the field with drives before
  // launching a move, so there is room to attack either side.
  reset: true,
  middle: 8,                 // "the middle" = within this many metres of centre
  // Moves the team may call, with how much they like each (0 = never).
  moves: { rooster: 1, m33: 1, wrap: 1, backdoor: 1, switch: 1 },
};

// A defensive policy names the pattern used in each part of the field.
// The patterns themselves are implemented by coach() in sim.js.
export const DEFAULT_DEFENCE = { open: 'pistons', tryline: 'cornershut' };
