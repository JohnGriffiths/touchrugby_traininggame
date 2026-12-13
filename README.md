# Touch Defence Trainer

A phone-first, browser-based training game for (FIT) touch rugby defence.
Up to six people each control one defender by tapping where they want the
player to go. Empty positions are filled by AI defenders, so it also works solo.

## Play

1. Open the site on any device and press **Start a new game**. That device is the host.
2. Others scan the QR code (☰ menu) or open the link and enter the 4-letter code.
3. Everyone taps a position (LW, LL, LM, RM, RL, RW) to take over that defender.
4. Host presses **Start**. Tap the field to move.

What the game teaches so far:

- After every touch, retreat behind the dashed onside line (7 m at a rollball, 10 m at a tap) before the ball is played.
- Hold the line, then move up together once the half picks up.
- Mark your opposite attacker and touch the ball carrier.
- Touching while offside gives a penalty and a fresh six. Six touches wins the ball back.

The host picks the defensive pattern, and the AI defenders and the coach hint both follow it:

- **Open field - Pistons** (default): the middles and links work as two mid + link pairs (LL + RM, LM + RL). One pair goes up together to make the touch while the other pair and the wings hold on the onside line; after each touch the pairs swap. Small arrows mark the current pair (can be turned off). Alternative: **Flat line** (everyone moves up together).
- **Try line - Corner / shut** (default): the defender beside the ruck on the ball side (corner) shoots off the line at the receiver; everyone else shuts - squeezes in and stays on the line. Alternative: **Hold line**.
- **Start from**: a restart near halfway, or straight into try-line defence.

The pattern logic lives in `coach()` in `js/sim.js`.

The host also sets how good the computer-run defenders are (**Sharp / Club / Social**). They always follow the pattern, but lower levels react later, move slower and stand slightly off their spot, so the attack finds more holes.

### Attack and the playbook

The red team follows an attacking policy: drive the ball back to the middle of the field, then run one of the
moves the host has switched on (32 / Rooster, 33, Wrap, Backdoor, Switch). The current call is shown on the field.

Moves and team policies are plain data in `js/playbook.js`, not code. A move names players relative to the ruck
(half, first / second runner out on the play side, first player on the back side), gives each a run line
(run straight, hit the channel between two defenders, loop round a team-mate) and lists the passes with their
trigger (after a set time, or when a defender gets close). Adding a coach's own move means adding one entry there.

The dashed white ring is the "coach hint": where your player should be. Turn it off in the menu once you have the flow.
The host can pick the speed (Learn / Steady / Match), pause, and reset scores.

The host device runs the game, so keep its screen on and the tab in the foreground.

## Hosting

It is a static site with no build step. On GitHub: **Settings → Pages → Deploy from a branch**,
pick the branch and `/ (root)`. The game is then at
`https://<user>.github.io/touchrugby_traininggame/`.

Multiplayer is peer-to-peer (WebRTC via [PeerJS](https://peerjs.com)). Phones connect directly
to the host device; the free public PeerJS broker is only used to introduce them. On some
mobile/corporate networks direct connections are blocked; being on the same Wi-Fi is the most reliable.

## Develop

```
npm start        # serves on http://localhost:8080
npm test         # headless simulation smoke test
```

- `js/sim.js` - game rules, attack AI, defensive "coach" (no DOM; runs in Node)
- `js/playbook.js` - attacking moves and team policies, as data
- `js/main.js` - UI, drawing, input, host/client logic
- `js/net.js` - PeerJS wrapper
- `vendor/` - PeerJS and qrcode-generator (both MIT)

To test multiplayer against your own PeerJS server, add `?peerHost=localhost&peerPort=9000` to the URL.
