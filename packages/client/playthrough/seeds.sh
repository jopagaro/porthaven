#!/bin/zsh
# The three seeds of the M1 play-through, in parallel: two 4-seat games and a 2-seat game.  seeds.sh <tag>
HERE=${0:A:h}; TAG=${1:-run}
A='{"mode":"solo","seats":4,"mortgageRule":"modern","chairs":[{"chair":2,"kind":"ai","rival":"Baron Ashgrove","difficulty":"Broker"},{"chair":3,"kind":"ai","rival":"Mrs. Vell","difficulty":"Broker"},{"chair":4,"kind":"ai","rival":"“Lucky” Corran","difficulty":"Broker"}],"bg":"self","perks":[],"vices":[],"victory":{"lastStanding":true,"mayor":true,"monopolist":true},"name":"A. Tester","ink":0,"seed":"1111","rules":{"harbour":true,"bribery":true,"mortgage":false,"clean":false}}'
B='{"mode":"solo","seats":4,"mortgageRule":"classic","chairs":[{"chair":2,"kind":"ai","rival":"Dmitri Sol","difficulty":"Magnate"},{"chair":3,"kind":"ai","rival":"Widow Marchetti","difficulty":"Clerk"},{"chair":4,"kind":"ai","rival":"The Hollis Trust","difficulty":"Tycoon"}],"bg":"old","perks":[],"vices":[],"victory":{"lastStanding":true,"mayor":true,"monopolist":true},"name":"B. Tester","ink":2,"seed":"2222","rules":{"harbour":true,"bribery":true,"mortgage":true,"clean":false}}'
C='{"mode":"solo","seats":2,"mortgageRule":"modern","chairs":[{"chair":2,"kind":"ai","rival":"Councillor Brask","difficulty":"Tycoon"}],"bg":"spec","perks":[],"vices":[],"victory":{"lastStanding":true,"mayor":true,"monopolist":true},"name":"C. Tester","ink":4,"seed":"3333","rules":{"harbour":true,"bribery":true,"mortgage":false,"clean":false}}'
$HERE/run.sh ${TAG}_A '{"maxQ":40,"verbose":true}' "$A" 5400 &
$HERE/run.sh ${TAG}_B '{"maxQ":40,"pace":"fast","watchProb":0.3,"bookEvery":2,"verbose":true}' "$B" 5400 &
$HERE/run.sh ${TAG}_C '{"maxQ":40,"buyReserve":100,"bidUpTo":1.1,"verbose":true}' "$C" 5400 &
wait
