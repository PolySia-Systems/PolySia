# Supervised Shadow matching and recovery

**Decision.** Independent reviewer ACCEPT for bounded A13/A14 on application candidate `5fc3ce81d908bb67fd8ed528b5beea686d207c20`. The branch also includes the polling regression at `317f3a42b83b5549f2158820168d56bbfd393262`.

A native engine process previously exited 139 after reserved IOC requests were matched from changing worker threads. A small isolated process now runs the unchanged upstream matcher on its own main thread. The controller owns database writes, reservations and retries. Provider reads stay concurrent.

The executor ran 19 installed checks plus a poll-token regression covering normal completion and failures. The independent reviewer installed a separate private, nontrading Helsinki namespace. Two subscribed runs processed eight native BUYs over four polling cycles. The two child process IDs stayed stable; each run ended at 71.920000 simulated cash. Poll tokens cleared after success and after an upstream read failure. An aged BUY produced no posting.

Terminating one warm matcher left 2.020000 reserved and cash 20. A retry debited exactly 2.020000 once while the sibling PID stayed stable. Suspending one matcher reached its 30-second deadline; its sibling posted during the wait and recovery posted once. In an initial cold run both first requests timed out and retained their reservations. A separate instrumented cold run succeeded. First-attempt completion across host loads is unverified. These results concern bounded supervised Shadow execution only.

**Public polling follow-up.** On an isolated Helsinki workspace the coordinator subscribed two separate USD 25 simulated runs to the first two wallets on the public weekly Predictions leaderboard. Each run recorded seven completed polls over approximately 100–110 seconds. The journal recorded zero new source actions, intents or gaps in that window. Both runs retained USD 25 cash and zero reserved. Database inspection after stopping the exercise confirmed that both were paused, supervision was off and the polling tokens had cleared. This exercises a quiet observation window. The independent matcher and recovery exercise above supplies the fill evidence.
