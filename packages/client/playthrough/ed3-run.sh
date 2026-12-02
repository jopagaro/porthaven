#!/bin/zsh
# The edition-3 controls run (ed3-controls.js), off screen and muted, in the play-through harness.
#   ed3-run.sh <name> [timeoutSec] [url]
# Needs the client built and served over http (see README.md). The page runs its engine in process (pre.js sets
# window.Worker = undefined) so the driver can set up each control's conditions in place. Output: $OUT/<name>/ (log.txt:
# "E3 PASS|FAIL ..." lines and "E3 RESULTS [...]").
HERE=${0:A:h}
OUT=${OUT:-$HERE/.runs}
NAME=${1:-ed3}; TO=${2:-1200}; URL=${3:-${PLAY_URL:-http://127.0.0.1:4186/play.html#new}}
[ -x $HERE/.bin/playwk ] || { mkdir -p $HERE/.bin && swiftc -O $HERE/playwk.swift -o $HERE/.bin/playwk || exit 1; }
D=$OUT/$NAME; mkdir -p "$D"; rm -f "${D:?}"/*.png(N)
CFG='{"maxQ":14,"bookEvery":9999,"offerEvery":9999,"markerEvery":9999,"moneyEvery":0,"marketEvery":0,"hallEvery":0,"termEvery":0,"postEvery":0,"offTurnEvery":0,"pauseAtQ":99,"maxShots":120,"stuckMs":15000,"skip":false}'
echo "window.__BOTCFG = Object.assign($CFG, {name: '$NAME', shots: '$D'});" > "$D/bot.js"
cat "$HERE/ed3-controls.js" >> "$D/bot.js"
cat "$HERE/bot.js" >> "$D/bot.js"
CH='{"mode":"solo","seats":4,"mortgageRule":"modern","chairs":[{"chair":2,"kind":"ai","rival":"Baron Ashgrove","difficulty":"Broker"},{"chair":3,"kind":"ai","rival":"Mrs. Vell","difficulty":"Broker"},{"chair":4,"kind":"ai","rival":"“Lucky” Corran","difficulty":"Broker"}],"bg":"self","perks":[],"vices":[],"victory":{"lastStanding":true,"mayor":true,"monopolist":false},"name":"E. Three","ink":0,"seed":"7373","rules":{"harbour":true,"bribery":true,"mortgage":false,"clean":false}}'
cat > "$D/pre.js" <<PRE
(function(){ try { window.Worker = undefined; } catch (e) {}
  var ch = $CH; try { if (!sessionStorage.getItem('e3.seeded')) { localStorage.clear(); localStorage.setItem('ll.save', JSON.stringify(ch)); sessionStorage.setItem('e3.seeded','1'); } } catch(e) {} })();
PRE
PRE_JS="$D/pre.js" DL_DIR="$D" $HERE/.bin/playwk "$URL" 1920 1080 "$D/bot.js" $TO > "$D/log.txt" 2>&1
echo "exit $?" >> "$D/log.txt"
grep -E "E3 (PASS|FAIL|TALLY)" "$D/log.txt" | tail -1
