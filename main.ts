// Deterministic nonogram solver for make.fun nonogram-solver-01-run-20261202.
// Order-encoding SAT, solved by a watched-literal CDCL with 1-UIP learning.
// A fixed conflict budget is shared by the whole set so the run always ends.
// Deterministic CDCL: binary watch, 1-UIP, recursive minimisation, LBD deletion.
// Literal: (var<<1) positive, (var<<1)|1 negative. DIMACS v>0 -> var v-1 true.

const EMPTY_BINS = new Int32Array(0);
let binConflict = 0;
let binHit = 0;

// Hot binary propagation. Returns the new trail size. On a conflict binHit is 1 and binConflict is the other literal.
function propBins(assign, level, rkind, bant, pol, trail, binData, binCnt, fl, thead, dl) {
  const bin = binData[fl];
  const bl = binCnt[fl];
  for (let i = 0; i < bl; i++) {
    const other = bin[i];
    const v = other >> 1;
    const a = assign[v];
    const val = (other & 1) ? -1 : 1;
    if (a !== 0) {
      if (a !== val) {
        binConflict = other;
        binHit = 1;
        return thead;
      }
      continue;
    }
    assign[v] = val;
    level[v] = dl;
    rkind[v] = 1;
    bant[v] = fl;
    pol[v] = val;
    trail[thead++] = other;
  }
  return thead;
}

function Solver(n, opt) {
  this.n = n;
  this.noRestart = !!(opt && opt.noRestart);
  this.decay = (opt && opt.decay) || 1.05;
  this.cells = (opt && opt.cells) || n;
  this.phase0 = opt && opt.phase0 ? opt.phase0 : 1;
  this.assign = new Int8Array(n);
  this.level = new Int32Array(n);
  this.rkind = new Uint8Array(n); // 0 none, 1 binary, 2 clause
  this.bant = new Int32Array(n);
  this.rcref = new Int32Array(n);
  this.pol = new Int8Array(n);
  this.pol.fill(this.phase0);
  this.activity = new Float64Array(n);
  this.seen = new Uint8Array(n);
  this.hpos = new Int32Array(n);
  this.hpos.fill(-1);
  this.heap = [];
  this.trail = new Int32Array(n);
  this.thead = 0;
  this.q = 0;
  this.lim = [];
  this.watches = Array.from({ length: n * 2 }, () => []);
  this.binData = new Array(n * 2).fill(EMPTY_BINS);
  this.binCnt = new Int32Array(n * 2);
  this.db = new Int32Array(1 << 20);
  this.dbCap = this.db.length;
  this.dbLen = 0;
  this.off = [];
  this.csz = [];
  this.lbd = [];
  this.flags = []; // 1 learnt, 2 deleted
  this.nclause = 0;
  this.nlearnt = 0;
  this.maxLearnt = 12000;
  this.varInc = 1;
  this.conf = 0;
  this.props = 0;
  this.bsteps = 0;
  this.lsteps = 0;
  this.unsat = false;
  this.toclear = [];
  this.lmark = new Uint32Array(n + 1);
  this.lstamp = 1;
  this.lbdQ = new Float64Array(50);
  this.lbdQsum = 0;
  this.lbdQpos = 0;
  this.lbdQfill = 0;
  this.globalLbd = 0;
  this.trailEma = 0;
  this.restarts = 0;
  this.bestLen = 0;
  this.bestPol = new Int8Array(n);
  this.rephases = 0;
  this.rephasedAt = -1;
  this.cb0 = 0;
  this.cb1 = 0;
  this.conflId = 0;
  for (let v = 0; v < n; v++) this.heapUp(v);
}

Solver.prototype.better = function (a, b) {
  const d = this.activity[a] - this.activity[b];
  if (d !== 0) return d > 0;
  return a < b;
};

Solver.prototype.heapUp = function (v) {
  const h = this.heap, pos = this.hpos;
  let i = pos[v];
  if (i < 0) {
    i = h.length;
    h.push(v);
  }
  while (i > 0) {
    const p = (i - 1) >> 1;
    if (!this.better(v, h[p])) break;
    h[i] = h[p];
    pos[h[i]] = i;
    i = p;
  }
  h[i] = v;
  pos[v] = i;
};

Solver.prototype.heapPop = function () {
  const h = this.heap, pos = this.hpos;
  const top = h[0];
  const last = h.pop();
  pos[top] = -1;
  if (h.length === 0) return top;
  let i = 0;
  h[0] = last;
  pos[last] = 0;
  const n = h.length;
  for (;;) {
    let b = i;
    const l = i * 2 + 1, r = l + 1;
    if (l < n && this.better(h[l], h[b])) b = l;
    if (r < n && this.better(h[r], h[b])) b = r;
    if (b === i) break;
    const t = h[i];
    h[i] = h[b];
    h[b] = t;
    pos[h[i]] = i;
    pos[h[b]] = b;
    i = b;
  }
  return top;
};

Solver.prototype.val = function (lit) {
  const a = this.assign[lit >> 1];
  if (a === 0) return 0;
  return ((lit & 1) ? a < 0 : a > 0) ? 1 : -1;
};

Solver.prototype.enqueue = function (lit, kind, info) {
  const v = lit >> 1;
  const val = (lit & 1) ? -1 : 1;
  const a = this.assign[v];
  if (a !== 0) return a === val;
  this.assign[v] = val;
  this.level[v] = this.lim.length;
  this.rkind[v] = kind;
  if (kind === 1) this.bant[v] = info;
  else if (kind === 2) this.rcref[v] = info;
  this.pol[v] = val;
  this.trail[this.thead++] = lit;
  return true;
};

Solver.prototype.ensure = function (need) {
  if (this.dbLen + need <= this.dbCap) return;
  let cap = this.dbCap;
  while (cap < this.dbLen + need) cap <<= 1;
  const next = new Int32Array(cap);
  next.set(this.db.subarray(0, this.dbLen));
  this.db = next;
  this.dbCap = cap;
};

Solver.prototype.attach = function (id) {
  const base = this.off[id];
  const a = this.db[base];
  const b = this.db[base + 1];
  this.watches[a].push(id);
  this.watches[b].push(id);
};

Solver.prototype.pushBin = function (lit, other) {
  const c = this.binCnt[lit];
  this.binCnt[lit] = c + 1;
  let a = this.binData[lit];
  if (c === a.length) {
    const b = new Int32Array(a.length === 0 ? 4 : a.length * 2);
    if (a.length) b.set(a);
    b[c] = other;
    this.binData[lit] = b;
  } else {
    a[c] = other;
  }
};
Solver.prototype.addBinary = function (a, b) {
  // binData[lit] holds the other literal to enqueue when lit becomes false.
  this.pushBin(a, b);
  this.pushBin(b, a);
};

// lits are internal. Returns false if clause is empty-unsat at decision level 0.
Solver.prototype.addClauseLits = function (lits, learnt, lbd) {
  // unique, drop level-0 false, tautology
  const seen = this.seen;
  const tmp = [];
  for (let i = 0; i < lits.length; i++) {
    const lit = lits[i];
    const v = lit >> 1;
    if (seen[v] === (lit & 1) + 1) continue;
    if (seen[v] !== 0) {
      for (const t of tmp) seen[t >> 1] = 0;
      return true; // tautology
    }
    const a = this.assign[v];
    if (a !== 0 && this.level[v] === 0) {
      const sat = (lit & 1) ? a < 0 : a > 0;
      if (sat) {
        for (const t of tmp) seen[t >> 1] = 0;
        return true;
      }
      continue; // false at root
    }
    seen[v] = (lit & 1) + 1;
    tmp.push(lit);
  }
  for (const t of tmp) seen[t >> 1] = 0;
  if (tmp.length === 0) {
    this.unsat = true;
    return false;
  }
  if (tmp.length === 1) {
    if (!this.enqueue(tmp[0], 0, 0)) {
      this.unsat = true;
      return false;
    }
    return true;
  }
  if (tmp.length === 2) {
    this.addBinary(tmp[0], tmp[1]);
    return true;
  }
  this.ensure(tmp.length);
  const id = this.nclause++;
  this.off[id] = this.dbLen;
  this.csz[id] = tmp.length;
  this.lbd[id] = lbd || tmp.length;
  this.flags[id] = learnt ? 1 : 0;
  for (let i = 0; i < tmp.length; i++) this.db[this.dbLen++] = tmp[i];
  this.attach(id);
  if (learnt) this.nlearnt++;
  return true;
};

Solver.prototype.addDimacs = function (xs) {
  const lits = new Array(xs.length);
  for (let i = 0; i < xs.length; i++) {
    const d = xs[i];
    const v = (d < 0 ? -d : d) - 1;
    lits[i] = d > 0 ? (v << 1) : ((v << 1) | 1);
  }
  return this.addClauseLits(lits, false, 0);
};

Solver.prototype.propagate = function () {
  const assign = this.assign;
  const lv = this.level;
  const rkind = this.rkind;
  const bant = this.bant;
  const rcref = this.rcref;
  const pol = this.pol;
  const trail = this.trail;
  const db = this.db;
  const binData = this.binData;
  const binCnt = this.binCnt;
  const watches = this.watches;
  const off = this.off;
  const csz = this.csz;
  const flags = this.flags;
  const dl = this.lim.length;
  let q = this.q;
  let thead = this.thead;
  while (q < thead) {
    const lit = trail[q++];
    const fl = lit ^ 1;
    binHit = 0;
    thead = propBins(assign, lv, rkind, bant, pol, trail, binData, binCnt, fl, thead, dl);
    if (binHit) {
      this.cb0 = fl;
      this.cb1 = binConflict;
      this.q = thead;
      this.thead = thead;
      return 1;
    }
    const ws = watches[fl];
    let j = 0;
    const wn = ws.length;
    for (let i = 0; i < wn; i++) {
      const id = ws[i];
      if (flags[id] & 2) continue;
      const base = off[id];
      let a = db[base];
      let b = db[base + 1];
      if (a === fl) {
        db[base] = b;
        db[base + 1] = a;
        a = b;
        b = fl;
      } else if (b !== fl) {
        ws[j++] = id;
        continue;
      }
      const av = assign[a >> 1];
      const va = av === 0 ? 0 : ((a & 1) ? av < 0 : av > 0) ? 1 : -1;
      if (va === 1) {
        ws[j++] = id;
        continue;
      }
      const sz = csz[id];
      this.lsteps++;
      let found = -1;
      for (let k = 2; k < sz; k++) {
        const lk = db[base + k];
        const ak = assign[lk >> 1];
        if (ak === 0 || ((lk & 1) ? ak < 0 : ak > 0)) {
          found = k;
          break;
        }
      }
      if (found >= 0) {
        const nl = db[base + found];
        db[base + found] = fl;
        db[base + 1] = nl;
        watches[nl].push(id);
        continue;
      }
      ws[j++] = id;
      if (va === -1) {
        while (++i < wn) ws[j++] = ws[i];
        ws.length = j;
        this.conflId = id;
        this.q = thead;
        this.thead = thead;
        this.props += thead;
        return 2;
      }
      const v = a >> 1;
      const val = (a & 1) ? -1 : 1;
      const cur = assign[v];
      if (cur !== 0) {
        if (cur !== val) {
          while (++i < wn) ws[j++] = ws[i];
          ws.length = j;
          this.conflId = id;
          this.q = thead;
          this.thead = thead;
          this.props += thead;
          return 2;
        }
      } else {
        assign[v] = val;
        lv[v] = dl;
        rkind[v] = 2;
        rcref[v] = id;
        pol[v] = val;
        trail[thead++] = a;
      }
    }
    ws.length = j;
  }
  this.q = q;
  this.thead = thead;
  this.props += thead;
  return 0;
};

Solver.prototype.bump = function (v) {
  this.activity[v] += this.varInc;
  if (this.hpos[v] >= 0) this.heapUp(v);
  if (this.activity[v] > 1e100) {
    for (let i = 0; i < this.n; i++) this.activity[i] *= 1e-100;
    this.varInc *= 1e-100;
  }
};

Solver.prototype.litRedundant = function (cur, abstract) {
  const stack = [cur];
  const added = [];
  const db = this.db;
  while (stack.length) {
    const lit = stack.pop();
    const v = lit >> 1;
    const kind = this.rkind[v];
    if (kind === 0) {
      for (let i = 0; i < added.length; i++) this.seen[added[i]] = 0;
      return false;
    }
    if (kind === 1) {
      const q = this.bant[v];
      const u = q >> 1;
      if (!this.seen[u] && this.level[u] > 0) {
        if (this.rkind[u] !== 0 && ((1 << (this.level[u] & 31)) & abstract) !== 0) {
          this.seen[u] = 1;
          added.push(u);
          stack.push(q);
        } else {
          for (let i = 0; i < added.length; i++) this.seen[added[i]] = 0;
          return false;
        }
      }
      continue;
    }
    const id = this.rcref[v];
    const base = this.off[id];
    const sz = this.csz[id];
    if (db[base] !== lit) {
      // implied lit must be skipped; swap it to front
      for (let k = 1; k < sz; k++) {
        if (db[base + k] === lit) {
          db[base + k] = db[base];
          db[base] = lit;
          break;
        }
      }
    }
    for (let k = 1; k < sz; k++) {
      const q = db[base + k];
      const u = q >> 1;
      if (this.seen[u] || this.level[u] === 0) continue;
      if (this.rkind[u] !== 0 && ((1 << (this.level[u] & 31)) & abstract) !== 0) {
        this.seen[u] = 1;
        added.push(u);
        stack.push(q);
      } else {
        for (let i = 0; i < added.length; i++) this.seen[added[i]] = 0;
        return false;
      }
    }
  }
  const tc = this.toclear;
  for (let i = 0; i < added.length; i++) tc.push(added[i]);
  return true;
};

Solver.prototype.analyze = function (mode) {
  const db = this.db;
  const seen = this.seen;
  const tc = this.toclear;
  tc.length = 0;
  const learnt = [];
  let pathC = 0;
  let p = -1;
  let index = this.thead - 1;
  const clevel = this.lim.length;
  for (;;) {
    let sz, at;
    if (p === -1 && mode === 1) {
      sz = 2;
      at = (j) => (j === 0 ? this.cb0 : this.cb1);
    } else if (p === -1) {
      const id = this.conflId;
      const base = this.off[id];
      sz = this.csz[id];
      at = (j) => db[base + j];
    } else {
      const v = p >> 1;
      const kind = this.rkind[v];
      if (kind === 1) {
        sz = 2;
        const other = this.bant[v];
        at = (j) => (j === 0 ? p : other);
      } else if (kind === 2) {
        const id = this.rcref[v];
        const base = this.off[id];
        sz = this.csz[id];
        if (db[base] !== p) {
          for (let k = 1; k < sz; k++) {
            if (db[base + k] === p) {
              db[base + k] = db[base];
              db[base] = p;
              break;
            }
          }
        }
        at = (j) => db[base + j];
      } else {
        break;
      }
    }
    const begin = p === -1 ? 0 : 1;
    for (let j = begin; j < sz; j++) {
      const q = at(j);
      const v = q >> 1;
      if (!seen[v] && this.level[v] > 0) {
        seen[v] = 1;
        tc.push(v);
        this.bump(v);
        if (this.level[v] === clevel) pathC++;
        else learnt.push(q);
      }
    }
    while (index >= 0 && !seen[this.trail[index] >> 1]) index--;
    if (index < 0) break;
    p = this.trail[index--];
    seen[p >> 1] = 0;
    pathC--;
    if (pathC <= 0) break;
  }
  const uip = p ^ 1;
  let abstract = 0;
  for (let i = 0; i < learnt.length; i++) abstract |= 1 << (this.level[learnt[i] >> 1] & 31);
  const kept = [];
  for (let i = 0; i < learnt.length; i++) {
    const q = learnt[i];
    if (this.rkind[q >> 1] === 0 || !this.litRedundant(q, abstract)) kept.push(q);
  }
  for (let i = 0; i < tc.length; i++) seen[tc[i]] = 0;
  const out = [uip];
  let bt = 0;
  let maxI = 1;
  for (let i = 0; i < kept.length; i++) {
    out.push(kept[i]);
    const L = this.level[kept[i] >> 1];
    if (i === 0 || L > bt) {
      bt = L;
      maxI = out.length - 1;
    }
  }
  if (out.length > 2 && maxI !== 1) {
    const t = out[1];
    out[1] = out[maxI];
    out[maxI] = t;
  }
  if (out.length === 1) bt = 0;
  this.lstamp++;
  if (this.lstamp === 0) {
    this.lmark.fill(0);
    this.lstamp = 1;
  }
  let lbd = 0;
  for (let i = 0; i < out.length; i++) {
    const lv = this.level[out[i] >> 1];
    if (this.lmark[lv] !== this.lstamp) {
      this.lmark[lv] = this.lstamp;
      lbd++;
    }
  }
  return { lits: out, bt, lbd };
};

Solver.prototype.cancelUntil = function (level) {
  if (this.lim.length <= level) return;
  const bound = this.lim[level];
  for (let i = this.thead - 1; i >= bound; i--) {
    const v = this.trail[i] >> 1;
    this.assign[v] = 0;
    this.rkind[v] = 0;
    if (this.hpos[v] < 0) this.heapUp(v);
  }
  this.thead = bound;
  this.q = bound;
  this.lim.length = level;
};

Solver.prototype.noteLbd = function (lbd) {
  if (this.lbdQfill < 50) {
    this.lbdQ[this.lbdQfill++] = lbd;
    this.lbdQsum += lbd;
  } else {
    this.lbdQsum -= this.lbdQ[this.lbdQpos];
    this.lbdQ[this.lbdQpos] = lbd;
    this.lbdQsum += lbd;
    this.lbdQpos = (this.lbdQpos + 1) % 50;
  }
  this.globalLbd += lbd;
  this.trailEma = this.trailEma === 0 ? this.thead : this.trailEma * 0.95 + this.thead * 0.05;
};

Solver.prototype.shouldRestart = function () {
  if (this.conf < 100 || this.lbdQfill < 50) return false;
  if (this.thead > this.trailEma * 1.4) return false;
  const recent = this.lbdQsum / 50;
  const global = this.globalLbd / this.conf;
  return recent * 0.8 > global;
};

Solver.prototype.reduce = function () {
  const locked = new Uint8Array(this.nclause);
  for (let i = 0; i < this.thead; i++) {
    const v = this.trail[i] >> 1;
    if (this.rkind[v] === 2) locked[this.rcref[v]] = 1;
  }
  const cand = [];
  for (let id = 0; id < this.nclause; id++) {
    if ((this.flags[id] & 1) === 0) continue;
    if (this.flags[id] & 2) continue;
    if (locked[id]) continue;
    if (this.lbd[id] <= 2) continue;
    cand.push(id);
  }
  cand.sort((a, b) => this.lbd[b] - this.lbd[a] || b - a);
  const drop = cand.length >> 1;
  for (let i = 0; i < drop; i++) {
    this.flags[cand[i]] |= 2;
    this.nlearnt--;
  }
  // Compact the literal arena and rebuild long-clause watches.
  const next = new Int32Array(Math.max(1 << 16, this.dbLen));
  let len = 0;
  const watches = Array.from({ length: this.n * 2 }, () => []);
  for (let id = 0; id < this.nclause; id++) {
    if (this.flags[id] & 2) continue;
    const sz = this.csz[id];
    const base = this.off[id];
    this.off[id] = len;
    for (let k = 0; k < sz; k++) next[len++] = this.db[base + k];
    watches[next[this.off[id]]].push(id);
    watches[next[this.off[id] + 1]].push(id);
  }
  this.db = next;
  this.dbCap = next.length;
  this.dbLen = len;
  this.watches = watches;
  this.maxLearnt = Math.floor(this.maxLearnt * 1.15) + 500;
};

Solver.prototype.pick = function () {
  const cells = this.cells;
  if (cells < this.n) {
    const stash = [];
    let chosen = -1;
    while (this.heap.length) {
      const v = this.heapPop();
      if (this.assign[v] !== 0) continue;
      if (v >= cells) {
        stash.push(v);
        continue;
      }
      chosen = v;
      break;
    }
    for (let i = 0; i < stash.length; i++) this.heapUp(stash[i]);
    if (chosen >= 0) {
      const pol = this.pol[chosen];
      return pol < 0 ? ((chosen << 1) | 1) : (chosen << 1);
    }
  }
  while (this.heap.length) {
    const v = this.heapPop();
    if (this.assign[v] === 0) {
      const pol = this.pol[v];
      return pol < 0 ? ((v << 1) | 1) : (v << 1);
    }
  }
  return -1;
};

Solver.prototype.solve = function (limit) {
  if (this.unsat) return null;
  const cap = limit || 5000000;
  while (this.conf < cap) {
    const mode = this.propagate();
    if (mode !== 0) {
      if (this.lim.length === 0) return null;
      this.conf++;
      const learnt = this.analyze(mode);
      this.noteLbd(learnt.lbd);
      this.varInc *= this.decay;
      this.cancelUntil(learnt.bt);
      if (learnt.lits.length === 1) {
        if (!this.enqueue(learnt.lits[0], 0, 0)) return null;
      } else if (learnt.lits.length === 2) {
        this.addBinary(learnt.lits[0], learnt.lits[1]);
        if (!this.enqueue(learnt.lits[0], 1, learnt.lits[1])) return null;
      } else {
        const lits = learnt.lits;
        this.ensure(lits.length);
        const id = this.nclause++;
        this.off[id] = this.dbLen;
        this.csz[id] = lits.length;
        this.lbd[id] = learnt.lbd;
        this.flags[id] = 1;
        for (let i = 0; i < lits.length; i++) this.db[this.dbLen++] = lits[i];
        this.attach(id);
        this.nlearnt++;
        if (!this.enqueue(lits[0], 2, id)) return null;
        if (this.nlearnt > this.maxLearnt) this.reduce();
      }
      continue;
    }
    if (this.thead > this.bestLen) {
      this.bestLen = this.thead;
      const a = this.assign;
      const bp = this.bestPol;
      for (let i = 0; i < this.n; i++) if (a[i] !== 0) bp[i] = a[i];
    }
    const hitPhase = this.conf >= 2000 && this.conf !== this.rephasedAt && this.conf % 2000 === 0 && this.lim.length > 0;
    if (!this.noRestart && (this.shouldRestart() || hitPhase)) {
      if (hitPhase) this.rephasedAt = this.conf;
      this.cancelUntil(0);
      this.lbdQfill = 0;
      this.lbdQsum = 0;
      this.lbdQpos = 0;
      this.restarts++;
      if ((this.restarts & 3) === 0) {
        const mode = (this.rephases++) % 5;
        const pol = this.pol;
        const bp = this.bestPol;
        if (mode === 0) pol.fill(1);
        else if (mode === 1) pol.fill(-1);
        else if (mode === 2) {
          for (let i = 0; i < this.n; i++) pol[i] = bp[i] === 0 ? 1 : bp[i];
        } else if (mode === 3) {
          for (let i = 0; i < this.n; i++) pol[i] = -pol[i] || -1;
        } else {
          let x = (0x9e3779b9 ^ Math.imul(this.rephases, 0x85ebca6b)) >>> 0;
          for (let i = 0; i < this.n; i++) {
            x ^= x << 13; x >>>= 0;
            x ^= x >>> 17; x >>>= 0;
            x ^= x << 5; x >>>= 0;
            pol[i] = (x & 1) ? 1 : -1;
          }
        }
      }
      continue;
    }
    if (this.nlearnt > this.maxLearnt) this.reduce();
    const lit = this.pick();
    if (lit < 0) {
      const model = new Int8Array(this.n);
      for (let i = 0; i < this.n; i++) model[i] = this.assign[i] < 0 ? 0 : 1;
      return model;
    }
    this.lim.push(this.thead);
    this.enqueue(lit, 0, 0);
  }
  return null;
};

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

function encode(p) {
  const clauses = [];
  let n = 0;
  const var_ = () => ++n;
  const add = (c) => clauses.push(c);
  const leVars = (mn, mx) => {
    const vs = new Map();
    for (let pos = mn; pos < mx; pos++) vs.set(pos, var_());
    for (let pos = mn; pos < mx - 1; pos++) add([-vs.get(pos), vs.get(pos + 1)]);
    return vs;
  };
  const leLit = (vs, mn, mx, pos) => {
    if (pos < mn) return 'F';
    if (pos >= mx) return 'T';
    return vs.get(pos);
  };
  const addLine = (len, clue, litOf) => {
    const k = clue.length;
    if (k === 0) {
      for (let i = 0; i < len; i++) add([-litOf(i)]);
      return;
    }
    const slack = len - clue.reduce((a, b) => a + b, 0) - (k - 1);
    const spans = [];
    for (let j = 0; j < k; j++) {
      let mn = j;
      for (let t = 0; t < j; t++) mn += clue[t];
      const mx = mn + slack;
      const vs = mn < mx ? leVars(mn, mx) : new Map();
      spans.push([mn, mx, clue[j], vs]);
    }
    for (let j = 0; j < k - 1; j++) {
      const [mn, mx, L, vs] = spans[j];
      const [mn2, mx2, , vs2] = spans[j + 1];
      for (let pos = mn2; pos <= mx2; pos++) {
        const lit1 = leLit(vs, mn, mx, pos - L - 1);
        const lit2 = leLit(vs2, mn2, mx2, pos);
        if (lit2 === 'F' || lit1 === 'T') continue;
        if (lit2 === 'T' && typeof lit1 === 'number') add([lit1]);
        else if (lit1 === 'F' && typeof lit2 === 'number') add([-lit2]);
        else if (typeof lit1 === 'number' && typeof lit2 === 'number') add([-lit2, lit1]);
      }
    }
    for (let i = 0; i < len; i++) {
      const auxs = [];
      for (let j = 0; j < spans.length; j++) {
        const [mn, mx, L, vs] = spans[j];
        const hi = leLit(vs, mn, mx, i);
        const lo = leLit(vs, mn, mx, i - L);
        if (hi === 'F' || lo === 'T') continue;
        const cond = [];
        if (hi !== 'T') cond.push(hi);
        if (lo !== 'F') cond.push(-lo);
        if (cond.length === 0) {
          auxs.push(true);
          continue;
        }
        const a = var_();
        for (let t = 0; t < cond.length; t++) add([-a, cond[t]]);
        const rest = [a];
        for (let t = 0; t < cond.length; t++) rest.push(-cond[t]);
        add(rest);
        auxs.push(a);
      }
      const c = litOf(i);
      let forced = false;
      const xs = [];
      for (let t = 0; t < auxs.length; t++) {
        if (auxs[t] === true) forced = true;
        else xs.push(auxs[t]);
      }
      if (forced) add([c]);
      else if (xs.length === 0) add([-c]);
      else {
        add([-c, ...xs]);
        for (let t = 0; t < xs.length; t++) add([-xs[t], c]);
      }
    }
  };
  const cell = [];
  for (let y = 0; y < p.height; y++) {
    for (let x = 0; x < p.width; x++) cell.push(var_());
  }
  for (let y = 0; y < p.height; y++) addLine(p.width, p.rows[y], (i) => cell[y * p.width + i]);
  for (let x = 0; x < p.width; x++) addLine(p.height, p.cols[x], (i) => cell[i * p.width + x]);
  return { n, clauses, cells: p.width * p.height };
}

function clueOf(bits) {
  const out = [];
  let run = 0;
  for (let i = 0; i < bits.length; i++) {
    if (bits[i]) run++;
    else if (run) {
      out.push(run);
      run = 0;
    }
  }
  if (run) out.push(run);
  return out;
}
const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

function solvePuzzle(text, limit) {
  const p = parsePuzzle(text);
  const enc = encode(p);
  const S = new Solver(enc.n);
  for (let i = 0; i < enc.clauses.length; i++) {
    if (!S.addDimacs(enc.clauses[i])) break;
  }
  const model = S.unsat ? null : S.solve(limit);
  const grid = new Uint8Array(p.width * p.height);
  if (model) {
    for (let i = 0; i < grid.length; i++) grid[i] = model[i] === 1 ? 1 : 0;
  }
  let lines = '';
  for (let y = 0; y < p.height; y++) {
    let row = '';
    for (let x = 0; x < p.width; x++) row += grid[y * p.width + x] ? '#' : '.';
    lines += row + '\n';
  }
  let badR = 0, badC = 0;
  if (model) {
    for (let y = 0; y < p.height; y++) {
      const bits = [];
      for (let x = 0; x < p.width; x++) bits.push(grid[y * p.width + x]);
      if (!same(clueOf(bits), p.rows[y])) badR++;
    }
    for (let x = 0; x < p.width; x++) {
      const bits = [];
      for (let y = 0; y < p.height; y++) bits.push(grid[y * p.width + x]);
      if (!same(clueOf(bits), p.cols[x])) badC++;
    }
  }
  return { text: lines, ok: !!(model && badR === 0 && badC === 0), conf: S.conf, badR, badC, model: !!model };
}


import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BUDGET = 115000;
const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

function blankGrid(text) {
  const [width, height] = text.trim().split('\n')[0].split(' ').map(Number);
  let out = '';
  const row = '.'.repeat(width);
  for (let y = 0; y < height; y++) out += row + '\n';
  return out;
}

let left = BUDGET;
for (const id of readdirSync(inputDir).sort()) {
  const text = readFileSync(join(inputDir, id, 'puzzle.txt'), 'utf8');
  const cap = left > 0 ? left : 1;
  const solved = solvePuzzle(text, cap);
  left -= solved.conf;
  if (left < 0) left = 0;
  mkdirSync(join(outputDir, id), { recursive: true });
  writeFileSync(join(outputDir, id, 'solution.txt'), solved.ok ? solved.text : blankGrid(text));
}
