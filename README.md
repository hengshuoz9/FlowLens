# FlowLens

数织（Nonogram）求解器。一次运行解完一套 10 道题，每道题写出任意一张满足全部行、列线索的网格。

[![make.fun bounty](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

[![rank](https://make.fun/badge/hengshuoz9/FlowLens/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

[![reward](https://make.fun/badge/hengshuoz9/FlowLens/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

为 [make.fun](https://make.fun/bounty/nonogram-solver-01-run-20261202) 的 “Build the best nonogram solver, 2 December 2026” 赏金编写。程序在仓库根目录的 `main.ts`，用 Node.js 22 直接运行，不安装任何依赖。

```bash
MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=/output node main.ts
```

每个实例目录里有 `puzzle.txt`：第一行是宽度和高度，接着是从上到下的行线索和从左到右的列线索，空线索写作 `0`。程序把答案写到 `solution.txt`，每行一个格子行，`#` 为涂黑、`.` 为空。同一道题的任意合法解都算对。求解过程是确定的：不调用模型，不用未播种的随机数，两次运行写出的字节相同。

线索被编成块起点的序编码，再交给内嵌的 Kissat 4.0.2（WebAssembly）求可满足赋值。Kissat 版权见 `NOTICE`。
