#!/bin/zsh
# One UI-only play-through in an off-screen WKWebView (the Mac app's engine).
#   run.sh <name> '<bot config json>' '<charter json or null>' [timeoutSec] [url]
# Needs: the client built and served over http (see README.md). Output: $OUT/<name>/ (log.txt, screenshots, downloads).
HERE=${0:A:h}
OUT=${OUT:-$HERE/.runs}
NAME=$1; CFG=$2; CH=${3:-null}; TO=${4:-3600}; URL=${5:-${PLAY_URL:-http://127.0.0.1:4186/play.html#new}}
[ -x $HERE/.bin/playwk ] || { mkdir -p $HERE/.bin && swiftc -O $HERE/playwk.swift -o $HERE/.bin/playwk || exit 1; }
D=$OUT/$NAME; mkdir -p $D; rm -f $D/*.png(N)
echo "window.__BOTCFG = Object.assign($CFG, {name: '$NAME', shots: '$D'});" > $D/bot.js
[ -n "$HOOK" ] && cat $HOOK >> $D/bot.js
cat $HERE/bot.js >> $D/bot.js
cat > $D/pre.js <<PRE
(function(){ var ch = $CH; try { if (ch && !sessionStorage.getItem('bot.seeded')) { localStorage.setItem('ll.save', JSON.stringify(ch)); localStorage.removeItem('ll.continue'); sessionStorage.setItem('bot.seeded','1'); } } catch(e) {} })();
PRE
PRE_JS=$D/pre.js DL_DIR=$D $HERE/.bin/playwk "$URL" 1920 1080 $D/bot.js $TO $IMPORT > $D/log.txt 2>&1
echo "exit $?" >> $D/log.txt
