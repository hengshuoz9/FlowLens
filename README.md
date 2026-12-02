# Nonogram solver

[![nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/hengshuoz9/FlowLens/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/hengshuoz9/FlowLens/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

Entry for the [make.fun](https://make.fun/bounty/nonogram-solver-01-run-20261202) bounty `nonogram-solver-01-run-20261202`.

`main.ts` is a deterministic Node 22 program. It reads each puzzle, encodes the clues as a Boolean formula, and searches for any grid that satisfies every row and column. One fixed conflict budget is shared by all ten puzzles, so two runs write the same bytes and the search does not watch the clock.

```bash
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
