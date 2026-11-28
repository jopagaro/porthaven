# Beta guide: a family game on one Wi-Fi

This is how to run a Lien & Ledger beta game at home: one Mac hosts, and everyone else plays in a
web browser on the same Wi-Fi. Nobody else installs anything. A table of four people with no AI
rivals works; so does any mix of people and AI rivals, from 2 to 8 chairs.

## What you need

- **The host:** the Mac app, `Lien and Ledger.app`. After a build it is at
  `packages/mac/src-tauri/target/release/bundle/macos/Lien and Ledger.app`.
- **Everyone else:** a laptop or tablet with a modern browser (Safari, Chrome, Firefox or Edge)
  on **the same Wi-Fi as the host Mac**. A big screen is best: the game is drawn for 1920×1080
  and scales down. A laptop or an iPad held landscape is fine; a phone is too small.
- About two hours for a first game. There is no time limit: the game runs until one magnate is
  left standing, or someone wins as Mayor or Monopolist (if you leave those switched on). You can
  stop at any time; the game saves itself every quarter.

## Run a game

### 1. On the host Mac: open the table

1. Open **Lien and Ledger** (the Mac app).
2. Press any key on the intro, then choose **Play with Friends**.
3. Choose **Host on this Mac**, then **To the Charter Office**.
4. Fill in the Charter Office's three forms:
   - **Form I:** your name.
   - **Form II, the Rivals:** the chairs at the table. Mark a chair **Friend** for each
     person who will play. Among friends everyone starts equal: ƒ2,000 each and nothing else.
   - **Form III, the Charter Terms:** the optional instant victories (Mayor, Monopolist) and
     the house rules (the Harbourmaster, bribery, mortgages).
5. Press **Begin**. The Telephone Exchange (the lobby) opens. It shows:
   - the **address** for friends, in large type, such as `192.168.1.20:4560/join/QPLM`;
   - the four-letter **table code**, such as `QP·LM`;
   - **The Table** on the right, with you in Chair I.

### 2. The first time only: allow incoming connections

If the Mac's firewall is on, macOS asks the first time you host:
*Do you want the application "lien-server" to accept incoming network connections?*
Choose **Allow**. If you miss the prompt or choose Deny, the game still looks fine on the host
Mac, but nobody else can connect. See *Troubleshooting* below to fix it.

A newly built copy of the app can ask again. Allow it again.

### 3. On everyone else's device: join

Each person does one of the following:

- **The link (easiest):** type the address from the lobby into the browser's address bar,
  exactly as shown, for example `192.168.1.20:4560/join/QPLM`. The join form opens with the
  code already filled in.
- **The code:** open `192.168.1.20:4560` (the address without `/join/...`), press any key on the
  intro, choose **Play with Friends**, then **Join with a Code**, and type the four letters.

Then, in the join form:

1. Type your name (the others see it).
2. Press **Ring the table**.
3. Press **Take a chair**. Your name appears on the host's Table with a green lamp.

### 4. On the host Mac: set the AI and begin

1. Set **AI rivals** with **−** and **+**. **0** is allowed: a family table of people only.
2. If there are AI rivals, pick how they play: **Clerk**, **Broker**, **Magnate** or **Tycoon**
   (from gentlest to hardest).
3. Check that everyone is listed, then press **Begin the game**. Every window goes to the board.

People must take their chairs before **Begin**. Someone who arrives late can still join a game
under way, but only by taking a chair an AI rival is playing.

## During the game

- **Your turn:** the big key at the bottom right says **Roll** (Space). When it is someone
  else's turn it says **Waiting** and names them.
- **Off your turn** you can still trade on the Bourse (the **Bourse** door, T, or the Book's
  Market chapter) and propose or answer deals. Everything else says *Only on your turn*.
- **Clocks:** an English auction ends 10 seconds after the last bid; sealed bids (the
  government land sale, tenders and receivers' sales) close after 45 seconds. The time left
  shows on the card and in the column of clocks. When a clock runs out, the server passes or
  seals an empty bid for anyone who has not answered.
- **The room plate** (top centre, "ROOM QPLM" with a lamp per chair) shows who is connected:
  green is a person at the table, amber is a person who is away, unlit is an AI rival. Click it
  to see the join address again. On the host Mac it also has **Save the game** and
  **Load a save…**.
- **Saving:** the game saves itself on the host Mac at the end of every quarter, in
  `~/Library/Application Support/dev.porthaven.lienandledger/saves`. Only the host can save
  or load: guests' room sheets have no Save or Load. To stop for the night, the host presses
  **Save the game** on the room plate (or the pause menu's Save) and quits the app.
- **Carrying on another day:** the host hosts a new table, everyone sits down **in the same
  chairs as before** (Chair I, II, III... in the same order) and the host begins. Then the host
  clicks the room plate, **Load a save…**, and picks the file. Every window jumps to the saved
  game; each chair keeps the name and the money it had in the save.

## Troubleshooting

**Nobody can open the address (the page times out)**
- **Firewall:** on the host Mac open *System Settings › Network › Firewall › Options*, find
  `lien-server` and set it to *Allow incoming connections*. If *Block all incoming
  connections* is on, turn it off.
- **Wrong network:** everyone must be on the same Wi-Fi as the host. A guest network, or a
  router with "client isolation" or "AP isolation" switched on, keeps devices apart. A phone on
  mobile data cannot join.
- **VPN:** switch off any VPN on the host Mac and on the joining device.
- **Check the connection:** on the joining device, open `http://192.168.1.20:4560/healthz`
  (with the host's address). It should say `ok`. If it does, the network is fine.
- Opening the address on the host Mac itself always works, so it does not test the firewall.

**The address does not load on one device only**
- Type it with no spaces, and with the `:` and the port number (for example `:4560`).
- Some browsers want `http://` at the front: `http://192.168.1.20:4560/join/QPLM`.
- On a Mac with macOS 15 or later, Chrome and Edge may ask for **Local Network** access the
  first time. Allow it (or check *System Settings › Privacy & Security › Local Network*).
- If the host Mac is on both Ethernet and Wi-Fi, the lobby shows a second address under
  "Also on this Mac's other networks". Try that one.
- Still stuck: the joining device can use another browser.

**"No table answers at QPLM"**
- Check the four letters. Codes never use the letters I or O.
- The host may have left the lobby or quit the app, which closes the table. Host again and use
  the new code.

**Someone dropped out (Wi-Fi blip, laptop lid closed, browser tab closed)**
- **Short drops fix themselves.** The window shows *Reconnecting* and carries on when the
  connection comes back.
- **If they are away for more than 2 minutes,** an AI plays their chair until they return.
  Their lamp on the room plate turns amber.
- **To come back,** reopen the same address in **the same browser on the same device**. The
  window goes straight back to their chair. The title's Friends screen also has a
  **Rejoin Table** plaque. If the window says the AI is playing their chair, press
  **Take my seat back**.
- A different device or browser cannot take back the same chair, because the chair's key is
  kept in the browser that sat down.

**The host Mac went to sleep, or the app was closed**
- Everyone's game stops while the host is away. When the host Mac wakes, the others reconnect.
- If the app was quit, the game was saved first (a file ending in `-shutdown.json` in the saves
  folder). Carry on as above: a new table, the same chairs, then **Load a save…**.

**Something looks stuck**
- Look at the big key: it names who the game is waiting on.
- A card you have not answered may be under a document. Close the Book, the Bourse or the Post
  (Esc) to bring it back.
- If one window looks wrong, reload the page (⌘R). It rejoins the same chair.

## What to report back

For each game, please note:

1. **The table:** how many people, how many AI rivals and their difficulty, and which devices
   and browsers people used.
2. **Joining:** did everyone get in? How did they join (link or code)? Did the firewall prompt
   appear, and did anything need fixing?
3. **How far you got:** the quarter you reached, how long it took, and how the game ended.
4. **Anything that went wrong**, with the quarter, whose turn it was and what was on screen.
   A photo of the screen helps. Examples:
   - a key that did nothing, or a card that would not close;
   - a window that stopped updating or showed *Reconnecting* for a long time;
   - a refusal you did not understand (the words in the hang tag);
   - money or deeds that looked wrong.
5. **Anything you saw that you should not have:** another player's exact cash, their
   Harbourmaster loan, their sealed bid before the reveal, a deal you were not part of.
6. **Words and looks:** text too small to read on your device, or wording that confused anyone.
7. **The saves:** if something went wrong, send the autosave files from
   `~/Library/Application Support/dev.porthaven.lienandledger/saves` on the host Mac.
8. **The fun:** what people enjoyed, what dragged, and what they wished they could do.
