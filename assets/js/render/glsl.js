/*
 * GLSL ES 3.00 to WGSL, for the subset of GLSL the map's shaders are
 * written in, so each shader has one source that both WebGL 2 (gl.js) and
 * WebGPU (gpu.js) draw with.
 *
 * translate(fragment, vertex, options) parses the shaders, works out every
 * expression's type, and writes WGSL, returning it with what the renderer
 * needs to know: the uniforms, as one uniform buffer, with each one's
 * offset and type; the textures, each with a binding and, where it is
 * sampled rather than only fetched, a sampler binding; the outputs; and,
 * with a vertex shader, its attributes. What it does not handle it throws
 * on, naming it, rather than guessing.
 *
 * WGSL differs from GLSL where it matters here in that it has no implicit
 * splatting of scalars in builtins (min(v, 0.0)), no ternary operator
 * (select() instead, which evaluates both sides), no assignment to
 * swizzles of more than one component, no out parameters (pointers
 * instead), immutable parameters, separate textures and samplers,
 * uniforms only in buffers, and many reserved words; every name the
 * shaders declare is written with a "z_" in front, so none can clash.
 *
 * Rows: WebGL draws its framebuffer's row 0 at the bottom of the canvas
 * and WebGPU at the top, while both keep row 0 of a texture first in
 * memory. So gl_FragCoord is the fragment's position as it is, for the
 * same layout in memory as WebGL, except with options.flipY, for drawing
 * to a canvas, where it is turned upside down; and a vertex shader's
 * gl_Position has its y negated, as WebGPU's clip space has y up where
 * the framebuffer rows run down.
 *
 * Part of the OpenTTD-style map on the home page; see main.js.
 *
 * This file is free software; you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, version 2. See https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 */

/* --- Types ----------------------------------------------------------- */

/* A type is { s: scalar ("f", "i", "u", "b"), n: components (1 to 4),
 * m: matrix columns (0 if not a matrix), a: array length (0 if not an
 * array), sampler: true for sampler2D, v: true for void }. */
var SCALARS = { float: "f", int: "i", uint: "u", bool: "b" };
var PREFIX = { f: "", i: "i", u: "u", b: "b" };
function parseTypeName(name) {
  if (SCALARS[name]) return { s: SCALARS[name], n: 1, m: 0, a: 0 };
  var v = /^([iub]?)vec([234])$/.exec(name);
  if (v) return { s: v[1] ? v[1] : "f", n: +v[2], m: 0, a: 0 };
  var m = /^mat([234])$/.exec(name);
  if (m) return { s: "f", n: +m[1], m: +m[1], a: 0 };
  if (name === "sampler2D") return { sampler: true, a: 0 };
  if (name === "void") return { v: true, a: 0 };
  return null;
}
function isTypeName(name) { return parseTypeName(name) !== null; }
function scalarOf(t) { return { s: t.s, n: 1, m: 0, a: 0 }; }
function vecOf(s, n) { return { s: s, n: n, m: 0, a: 0 }; }
function same(a, b) { return a.s === b.s && a.n === b.n && a.m === b.m && a.a === b.a; }
function wgslType(t) {
  if (t.a) return "array<" + wgslType({ s: t.s, n: t.n, m: t.m, a: 0 }) + ", " + t.a + ">";
  if (t.m) return "mat" + t.m + "x" + t.n + "f";
  var scalar = { f: "f32", i: "i32", u: "u32", b: "bool" }[t.s];
  if (t.n === 1) return scalar;
  return "vec" + t.n + (t.s === "b" ? "<bool>" : t.s === "f" ? "f" : t.s);
}
function glslTypeName(t) {
  if (t.m) return "mat" + t.m;
  if (t.n === 1) return { f: "float", i: "int", u: "uint", b: "bool" }[t.s];
  return PREFIX[t.s] + "vec" + t.n;
}

/* --- Tokens ---------------------------------------------------------- */

var OPERATORS = ["<<=", ">>=", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<", ">>", "<=", ">=", "==", "!=", "&&", "||",
  "+", "-", "*", "/", "%", "&", "|", "^", "<", ">", "=", "!", "~", "?", ":", ";", ",", ".", "(", ")", "[", "]", "{", "}"];

function tokenize(source) {
  var tokens = [], i = 0, n = source.length;
  while (i < n) {
    var c = source[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === "/" && source[i + 1] === "/") { while (i < n && source[i] !== "\n") i++; continue; }
    if (c === "/" && source[i + 1] === "*") { i = source.indexOf("*/", i) + 2; continue; }
    if (c === "#") { while (i < n && source[i] !== "\n") i++; continue; }
    var m = /^(?:\d+\.\d*(?:[eE][-+]?\d+)?|\.\d+(?:[eE][-+]?\d+)?|\d+[eE][-+]?\d+|\d+u?)/.exec(source.slice(i, i + 40));
    if (m && /[\d.]/.test(c) && !(c === "." && !/\d/.test(source[i + 1]))) {
      tokens.push({ k: "num", v: m[0] });
      i += m[0].length;
      continue;
    }
    var id = /^[A-Za-z_]\w*/.exec(source.slice(i, i + 64));
    if (id) {
      tokens.push({ k: "id", v: id[0] });
      i += id[0].length;
      continue;
    }
    var op = null;
    for (var o = 0; o < OPERATORS.length; o++) {
      if (source.startsWith(OPERATORS[o], i)) { op = OPERATORS[o]; break; }
    }
    if (!op) throw new Error("glsl: unexpected " + JSON.stringify(source.slice(i, i + 20)));
    tokens.push({ k: "op", v: op });
    i += op.length;
  }
  tokens.push({ k: "end", v: "" });
  return tokens;
}

/* --- Parser ---------------------------------------------------------- */

function Parser(tokens) {
  this.t = tokens;
  this.i = 0;
  /* Global int constants given by a number, which array sizes may name. */
  this.ints = {};
}
Parser.prototype.peek = function (o) { return this.t[this.i + (o || 0)]; };
Parser.prototype.next = function () { return this.t[this.i++]; };
Parser.prototype.is = function (v, o) { var t = this.peek(o); return t.v === v && t.k !== "num"; };
Parser.prototype.eat = function (v) {
  var t = this.next();
  if (t.v !== v) throw new Error("glsl: expected " + v + " but found " + JSON.stringify(t.v) + " near " + this.context());
  return t;
};
Parser.prototype.accept = function (v) {
  if (this.is(v)) { this.i++; return true; }
  return false;
};
Parser.prototype.ident = function () {
  var t = this.next();
  if (t.k !== "id") throw new Error("glsl: expected a name, found " + JSON.stringify(t.v) + " near " + this.context());
  return t.v;
};
Parser.prototype.context = function () {
  return this.t.slice(Math.max(0, this.i - 8), this.i + 8).map(function (t) { return t.v; }).join(" ");
};
var PRECISIONS = { highp: 1, mediump: 1, lowp: 1 };
Parser.prototype.type = function () {
  while (PRECISIONS[this.peek().v]) this.next();
  var name = this.ident(), t = parseTypeName(name);
  if (!t) throw new Error("glsl: unknown type " + name);
  return t;
};
Parser.prototype.arraySize = function () {
  if (!this.accept("[")) return 0;
  var n = this.next(), size = n.k === "num" ? parseInt(n.v, 10) : this.ints[n.v];
  if (!(size > 0)) throw new Error("glsl: array size " + JSON.stringify(n.v) + " is not a number or an int constant near " + this.context());
  this.eat("]");
  return size;
};
Parser.prototype.withArray = function (t, a) {
  if (!a) return t;
  var c = Object.assign({}, t);
  c.a = a;
  return c;
};

/* Top level: a list of declarations. */
Parser.prototype.program = function () {
  var decls = [];
  while (this.peek().k !== "end") {
    if (this.accept("precision")) {
      while (!this.accept(";")) this.next();
      continue;
    }
    var qualifiers = {};
    for (;;) {
      if (this.accept("uniform")) qualifiers.uniform = true;
      else if (this.accept("in")) qualifiers["in"] = true;
      else if (this.accept("out")) qualifiers.out = true;
      else if (this.accept("flat")) qualifiers.flat = true;
      else if (this.accept("const")) qualifiers["const"] = true;
      else if (this.is("layout")) {
        this.next();
        this.eat("(");
        this.eat("location");
        this.eat("=");
        qualifiers.location = parseInt(this.next().v, 10);
        this.eat(")");
      } else break;
    }
    var type = this.type(), name = this.ident();
    if (this.is("(") && !qualifiers.uniform && !qualifiers["const"]) {
      decls.push(this.func(type, name));
      continue;
    }
    var items = [];
    for (;;) {
      var t = this.withArray(type, this.arraySize()), init = null;
      if (this.accept("=")) init = this.expression(1);
      if (qualifiers["const"] && t.s === "i" && t.n === 1 && !t.a && init && init.kind === "num") this.ints[name] = parseInt(init.v, 10);
      items.push({ name: name, type: t, init: init });
      if (!this.accept(",")) break;
      name = this.ident();
    }
    this.eat(";");
    items.forEach(function (it) {
      decls.push({ kind: "global", q: qualifiers, name: it.name, type: it.type, init: it.init });
    });
  }
  return decls;
};
Parser.prototype.func = function (ret, name) {
  this.eat("(");
  var params = [];
  if (!this.is(")")) {
    do {
      if (this.accept("void") && this.is(")")) break;
      var out = false;
      if (this.accept("out") || this.accept("inout")) out = true;
      else this.accept("in");
      var t = this.type(), n = this.ident();
      params.push({ name: n, type: this.withArray(t, this.arraySize()), out: out });
    } while (this.accept(","));
  }
  this.eat(")");
  return { kind: "func", ret: ret, name: name, params: params, body: this.block() };
};
Parser.prototype.block = function () {
  this.eat("{");
  var body = [];
  while (!this.accept("}")) body.push(this.statement());
  return { kind: "block", body: body };
};
Parser.prototype.startsDeclaration = function () {
  var t = this.peek();
  if (t.k !== "id") return false;
  if (t.v === "const" || PRECISIONS[t.v]) return true;
  return isTypeName(t.v) && this.peek(1).k === "id";
};
Parser.prototype.declaration = function () {
  var isConst = this.accept("const"), type = this.type(), items = [];
  do {
    var name = this.ident(), t = this.withArray(type, this.arraySize()), init = null;
    if (this.accept("=")) init = this.expression(1);
    items.push({ name: name, type: t, init: init });
  } while (this.accept(","));
  return { kind: "decl", isConst: isConst, items: items };
};
Parser.prototype.statement = function () {
  if (this.is("{")) return this.block();
  if (this.accept(";")) return { kind: "block", body: [] };
  if (this.accept("if")) {
    this.eat("(");
    var cond = this.expression(0);
    this.eat(")");
    var then = this.statement(), other = null;
    if (this.accept("else")) other = this.statement();
    return { kind: "if", cond: cond, then: then, other: other };
  }
  if (this.accept("for")) {
    this.eat("(");
    var init = null;
    if (!this.is(";")) init = this.startsDeclaration() ? this.declaration() : { kind: "expr", e: this.expression(0) };
    this.eat(";");
    var test = this.is(";") ? null : this.expression(0);
    this.eat(";");
    var update = this.is(")") ? null : this.expression(0);
    this.eat(")");
    return { kind: "for", init: init, test: test, update: update, body: this.statement() };
  }
  if (this.accept("while")) {
    this.eat("(");
    var c = this.expression(0);
    this.eat(")");
    return { kind: "while", cond: c, body: this.statement() };
  }
  if (this.accept("break")) { this.eat(";"); return { kind: "break" }; }
  if (this.accept("continue")) { this.eat(";"); return { kind: "continue" }; }
  if (this.accept("discard")) { this.eat(";"); return { kind: "discard" }; }
  if (this.accept("return")) {
    var e = this.is(";") ? null : this.expression(0);
    this.eat(";");
    return { kind: "return", e: e };
  }
  if (this.startsDeclaration()) {
    var d = this.declaration();
    this.eat(";");
    return d;
  }
  var x = this.expression(0);
  this.eat(";");
  return { kind: "expr", e: x };
};

/* Expressions, by precedence climbing. Levels: 0 assignment, 1 ternary,
 * then the binary operators. */
var BINARY = [["||"], ["^^"], ["&&"], ["|"], ["^"], ["&"], ["==", "!="], ["<", ">", "<=", ">="], ["<<", ">>"], ["+", "-"], ["*", "/", "%"]];
var ASSIGN = { "=": 1, "+=": 1, "-=": 1, "*=": 1, "/=": 1, "%=": 1, "&=": 1, "|=": 1, "^=": 1, "<<=": 1, ">>=": 1 };
Parser.prototype.expression = function (level) {
  if (level === 0) {
    var left = this.expression(1);
    var t = this.peek();
    if (t.k === "op" && ASSIGN[t.v]) {
      this.next();
      return { kind: "assign", op: t.v, target: left, value: this.expression(0) };
    }
    return left;
  }
  if (level === 1) {
    var cond = this.binary(0);
    if (this.accept("?")) {
      var a = this.expression(0);
      this.eat(":");
      var b = this.expression(1);
      return { kind: "ternary", cond: cond, a: a, b: b };
    }
    return cond;
  }
  throw new Error("glsl: bad expression level");
};
Parser.prototype.binary = function (level) {
  if (level === BINARY.length) return this.unary();
  var left = this.binary(level + 1);
  for (;;) {
    var t = this.peek();
    if (t.k !== "op" || BINARY[level].indexOf(t.v) < 0) return left;
    this.next();
    left = { kind: "binary", op: t.v, a: left, b: this.binary(level + 1) };
  }
};
Parser.prototype.unary = function () {
  var t = this.peek();
  if (t.k === "op" && (t.v === "-" || t.v === "+" || t.v === "!" || t.v === "~")) {
    this.next();
    return { kind: "unary", op: t.v, e: this.unary() };
  }
  if (t.k === "op" && (t.v === "++" || t.v === "--")) {
    this.next();
    return { kind: "incr", op: t.v, e: this.unary() };
  }
  return this.postfix(this.primary());
};
Parser.prototype.postfix = function (e) {
  for (;;) {
    if (this.accept("[")) {
      var index = this.expression(0);
      this.eat("]");
      e = { kind: "index", e: e, index: index };
    } else if (this.accept(".")) {
      e = { kind: "member", e: e, name: this.ident() };
    } else if (this.is("++") || this.is("--")) {
      e = { kind: "incr", op: this.next().v, e: e };
    } else return e;
  }
};
Parser.prototype.args = function () {
  var args = [];
  this.eat("(");
  if (!this.is(")")) {
    do args.push(this.expression(1)); while (this.accept(","));
  }
  this.eat(")");
  return args;
};
Parser.prototype.primary = function () {
  var t = this.next();
  if (t.k === "num") return { kind: "num", v: t.v };
  if (t.v === "(") {
    var e = this.expression(0);
    this.eat(")");
    return { kind: "paren", e: e };
  }
  if (t.k === "id") {
    if (t.v === "true" || t.v === "false") return { kind: "bool", v: t.v };
    if (isTypeName(t.v) && this.is("[")) {
      this.eat("[");
      this.eat("]");
      return { kind: "arrayCtor", type: parseTypeName(t.v), args: this.args() };
    }
    if (this.is("(")) return { kind: "call", name: t.v, args: this.args() };
    return { kind: "name", name: t.v };
  }
  throw new Error("glsl: unexpected " + JSON.stringify(t.v) + " near " + this.context());
};

/* --- Translation ----------------------------------------------------- */

function Scope(parent) {
  this.parent = parent;
  this.vars = {};
}
Scope.prototype.find = function (name) {
  for (var s = this; s; s = s.parent) if (s.vars[name]) return s.vars[name];
  return null;
};

var FLOAT = vecOf("f", 1), INT = vecOf("i", 1), UINT = vecOf("u", 1), BOOL = vecOf("b", 1);

/* GLSL builtins as WGSL, by how their result's type follows from their
 * arguments': "same" (the first argument's), "widest" (the widest
 * argument's), "x" (the last argument's), or a fixed type. Those listed in
 * SPLAT need every argument the result's size. */
var BUILTINS = {
  radians: "same", degrees: "same", sin: "same", cos: "same", tan: "same", asin: "same", acos: "same",
  exp: "same", log: "same", exp2: "same", log2: "same", sqrt: "same", inversesqrt: "same",
  abs: "same", sign: "same", floor: "same", ceil: "same", fract: "same", trunc: "same",
  min: "widest", max: "widest", clamp: "same", mix: "widest", step: "x", smoothstep: "x", pow: "same",
  normalize: "same", reflect: "same", length: "scalar", distance: "scalar", dot: "scalar", cross: "same",
  all: "bool", any: "bool",
};
var SPLAT = { min: 1, max: 1, clamp: 1, step: 1, smoothstep: 1, pow: 1 };
var COMPARE = { lessThan: "<", lessThanEqual: "<=", greaterThan: ">", greaterThanEqual: ">=", equal: "==", notEqual: "!=" };

function Translator(options) {
  this.options = options;
  this.functions = {};
  this.globals = new Scope(null);
  this.uniforms = [];
  this.textures = [];
  this.out = [];
  this.temp = 0;
}

Translator.prototype.error = function (message) { throw new Error("glsl: " + message); };

/* The WGSL for a name the shaders declare. */
function own(name) { return "z_" + name; }

/* Literals: GLSL "1." and ".5" are "1.0" and "0.5" in WGSL. */
function numberText(v) {
  if (/^\d+\.$/.test(v)) return v + "0";
  if (/^\./.test(v)) return "0" + v;
  if (/^\d+\.[eE]/.test(v)) return v.replace(".", ".0");
  return v;
}
function numberType(v) {
  if (/u$/.test(v)) return UINT;
  if (/[.eE]/.test(v)) return FLOAT;
  return INT;
}

/* expr(e, scope) returns { c: WGSL text, t: type, lit: true for a bare
 * integer literal, which WGSL lets stand for any scalar }. */
Translator.prototype.expr = function (e, scope) {
  var self = this;
  switch (e.kind) {
    case "num": return { c: numberText(e.v), t: numberType(e.v), lit: numberType(e.v) === INT };
    case "bool": return { c: e.v, t: BOOL };
    case "paren": {
      var p = this.expr(e.e, scope);
      return { c: "(" + p.c + ")", t: p.t, lit: p.lit };
    }
    case "name": return this.name(e.name, scope);
    case "member": {
      var base = this.expr(e.e, scope);
      if (!/^[xyzwrgba]{1,4}$/.test(e.name)) this.error("unknown member ." + e.name);
      return { c: base.c + "." + e.name, t: e.name.length === 1 ? scalarOf(base.t) : vecOf(base.t.s, e.name.length) };
    }
    case "index": {
      var arr = this.expr(e.e, scope), index = this.expr(e.index, scope), t;
      if (arr.t.a) t = Object.assign({}, arr.t, { a: 0 });
      else if (arr.t.m) t = vecOf("f", arr.t.n);
      else t = scalarOf(arr.t);
      return { c: arr.c + "[" + index.c + "]", t: t };
    }
    case "unary": {
      var u = this.expr(e.e, scope);
      return { c: e.op === "+" ? u.c : e.op + u.c, t: u.t, lit: u.lit && e.op === "-" };
    }
    case "binary": return this.binary(e, scope);
    case "ternary": {
      var c = this.expr(e.cond, scope), a = this.expr(e.a, scope), b = this.expr(e.b, scope);
      var rt = a.lit && !b.lit ? b.t : a.t;
      /* select() of two integer literals is an i32, not a literal. */
      return { c: "select(" + b.c + ", " + a.c + ", " + c.c + ")", t: rt };
    }
    case "call": return this.call(e, scope);
    case "arrayCtor": {
      var args = e.args.map(function (x) { return self.expr(x, scope); });
      var at = Object.assign({}, e.type, { a: args.length });
      return { c: wgslType(at) + "(" + args.map(function (x) { return self.convert(x, e.type); }).join(", ") + ")", t: at };
    }
    case "assign": case "incr": this.error("assignment inside an expression is not supported: " + JSON.stringify(e).slice(0, 80));
  }
  this.error("unknown expression " + e.kind);
};

Translator.prototype.name = function (name, scope) {
  if (name === "gl_FragCoord") return { c: "gl_FragCoord", t: vecOf("f", 4) };
  if (name === "gl_VertexID") return { c: "i32(gl_VertexID)", t: INT };
  var v = scope.find(name);
  if (!v) this.error("unknown name " + name);
  return { c: v.c, t: v.t };
};

/* x converted to the scalar type of t (a type), where it differs. */
Translator.prototype.convert = function (x, t) {
  if (x.t.s === t.s || x.lit) return x.c;
  return wgslType(x.t.n === 1 ? scalarOf(t) : vecOf(t.s, x.t.n)) + "(" + x.c + ")";
};

/* x made n components wide, where it is a scalar. */
function splat(x, t) {
  if (t.n === 1 || t.m || x.t.n !== 1) return x.c;
  return wgslType(t) + "(" + x.c + ")";
}

Translator.prototype.binary = function (e, scope) {
  var a = this.expr(e.a, scope), b = this.expr(e.b, scope), op = e.op;
  /* WGSL wants parentheses where operators of different kinds meet, as
   * "*" and "^": every operand that is itself an operation gets them. */
  if (e.a.kind === "binary" || e.a.kind === "ternary") a = { c: "(" + a.c + ")", t: a.t, lit: a.lit };
  if (e.b.kind === "binary" || e.b.kind === "ternary") b = { c: "(" + b.c + ")", t: b.t, lit: b.lit };
  if (op === "^^") return { c: "(" + a.c + " != " + b.c + ")", t: BOOL };
  if (op === "&&" || op === "||") return { c: a.c + " " + op + " " + b.c, t: BOOL };
  var t;
  if (["==", "!=", "<", ">", "<=", ">="].indexOf(op) >= 0) t = BOOL;
  else if (a.t.m && !b.t.m && b.t.n > 1) t = vecOf("f", a.t.n);
  else if (b.t.m && !a.t.m && a.t.n > 1) t = vecOf("f", b.t.m);
  else if (a.t.m) t = a.t;
  else if (b.t.m) t = b.t;
  else if (a.lit && !b.lit) t = b.t;
  else if (b.lit && !a.lit) t = a.t;
  else t = a.t.n >= b.t.n ? a.t : b.t;
  /* WGSL's shifts take an unsigned count. */
  /* WGSL has no bitwise operators between a vector and a scalar. */
  if (op === "&" || op === "|" || op === "^") {
    if (a.t.n > 1 && b.t.n === 1) b = { c: wgslType(a.t) + "(" + b.c + ")", t: a.t };
    if (b.t.n > 1 && a.t.n === 1) a = { c: wgslType(b.t) + "(" + a.c + ")", t: b.t };
  }
  if (op === "<<" || op === ">>") {
    if (b.t.s !== "u" && !b.lit) b = { c: "u32(" + b.c + ")", t: UINT };
    /* and, shifting a vector, a vector of counts. */
    if (a.t.n > 1 && b.t.n === 1) b = { c: "vec" + a.t.n + "u(" + b.c + ")", t: vecOf("u", a.t.n) };
    t = a.t;
  }
  return { c: a.c + " " + op + " " + b.c, t: t, lit: a.lit && b.lit };
};

var TEXTURE_FUNCTIONS = { texture: 1, textureLod: 1, textureGrad: 1, texelFetch: 1, textureSize: 1 };
Translator.prototype.call = function (e, scope) {
  var self = this, name = e.name, f = this.functions[name];
  /* Samplers are not values: texture functions name them, and user
   * functions taking them get the texture and the sampler. */
  var args = e.args.map(function (x, i) {
    if ((TEXTURE_FUNCTIONS[name] && i === 0) || (f && f.params[i] && f.params[i].type.sampler)) return null;
    return self.expr(x, scope);
  });
  var ctor = parseTypeName(name);
  if (ctor && !ctor.sampler && !ctor.v) {
    /* GLSL converts each argument to the constructor's scalar type. */
    if (args.length === 1 && args[0].t.n === ctor.n && !ctor.m && !args[0].t.m && args[0].t.s === ctor.s) return { c: wgslType(ctor) + "(" + args[0].c + ")", t: ctor };
    return { c: wgslType(ctor) + "(" + args.map(function (x) { return self.convert(x, ctor); }).join(", ") + ")", t: ctor };
  }
  if (f) {
    var parts = args.map(function (x, i) {
      if (f.params[i].type.sampler) {
        var tex = self.texture(e.args[i], true, scope);
        return tex.t + ", " + tex.s;
      }
      if (f.params[i].out) {
        var arg = e.args[i];
        if (arg.kind !== "name") self.error("out argument must be a variable in " + name);
        var v = scope.find(arg.name);
        return v.pointer ? v.pointer : "&" + v.c;
      }
      return x.lit && f.params[i].type.s === "f" ? x.c + ".0" : x.c;
    });
    return { c: own(name) + "(" + parts.join(", ") + ")", t: f.ret };
  }
  var tex;
  switch (name) {
    case "texture":
      tex = this.texture(e.args[0], true, scope);
      return { c: "textureSampleLevel(" + tex.t + ", " + tex.s + ", " + args[1].c + ", 0.0)", t: vecOf("f", 4) };
    case "textureLod":
      tex = this.texture(e.args[0], true, scope);
      return { c: "textureSampleLevel(" + tex.t + ", " + tex.s + ", " + args[1].c + ", " + args[2].c + ")", t: vecOf("f", 4) };
    case "textureGrad":
      tex = this.texture(e.args[0], true, scope);
      return { c: "textureSampleGrad(" + tex.t + ", " + tex.s + ", " + args[1].c + ", " + args[2].c + ", " + args[3].c + ")", t: vecOf("f", 4) };
    case "texelFetch":
      tex = this.texture(e.args[0], false, scope);
      return { c: "textureLoad(" + tex.t + ", " + args[1].c + ", " + args[2].c + ")", t: vecOf("f", 4) };
    case "textureSize":
      tex = this.texture(e.args[0], false, scope);
      return { c: "vec2i(textureDimensions(" + tex.t + ", " + args[1].c + "))", t: vecOf("i", 2) };
    case "mod":
      /* Arguments in parentheses: they may be expressions, as i + o. */
      var ma = "(" + args[0].c + ")", mb = "(" + args[1].c + ")";
      return { c: "(" + ma + " - " + mb + " * floor(" + ma + " / " + mb + "))", t: args[0].t };
    case "atan":
      if (args.length === 2) return { c: "atan2(" + args[0].c + ", " + args[1].c + ")", t: args[0].t };
      return { c: "atan(" + args[0].c + ")", t: args[0].t };
  }
  if (COMPARE[name]) return { c: "((" + args[0].c + ") " + COMPARE[name] + " (" + args[1].c + "))", t: vecOf("b", args[0].t.n) };
  var rule = BUILTINS[name];
  if (!rule) this.error("unknown function " + name);
  var t;
  if (rule === "same") t = args[0].t;
  else if (rule === "x") t = args[args.length - 1].t;
  else if (rule === "scalar") t = scalarOf(args[0].t);
  else if (rule === "bool") t = BOOL;
  else t = args.reduce(function (w, x) { return x.t.n > w.t.n && !x.lit ? x : w; }, args[0]).t;
  if (args.every(function (x) { return x.lit; }) && t.s === "i") t = INT;
  var parts = args.map(function (x, i) {
    if (name === "mix" && i === 2) return x.c;
    if (SPLAT[name] || name === "mix") return splat(x, t);
    return x.c;
  });
  return { c: (RENAMED[name] || name) + "(" + parts.join(", ") + ")", t: t };
};
var RENAMED = { inversesqrt: "inverseSqrt" };

/* The texture and sampler WGSL names for a sampler expression: a uniform
 * sampler2D, or one element of an array of them at a constant index. */
Translator.prototype.texture = function (e, sampled, scope) {
  var name, index = null;
  if (e.kind === "name" && scope) {
    var param = scope.find(e.name);
    if (param && param.sampler) return { t: "t_" + own(e.name), s: "s_" + own(e.name) };
  }
  if (e.kind === "name") name = e.name;
  else if (e.kind === "index" && e.e.kind === "name" && e.index.kind === "num") {
    name = e.e.name;
    index = parseInt(e.index.v, 10);
  } else this.error("textures must be named, or indexed by a number");
  var key = index === null ? name : name + "_" + index;
  var tex = null;
  for (var i = 0; i < this.textures.length; i++) if (this.textures[i].name === key) tex = this.textures[i];
  if (!tex) {
    var u = this.uniformSamplers[name];
    if (!u) this.error("unknown sampler " + name);
    tex = { name: key, sampled: false };
    this.textures.push(tex);
  }
  if (sampled) tex.sampled = true;
  return { t: "t_" + key, s: "s_" + key };
};

/* --- Statements ------------------------------------------------------ */

Translator.prototype.lvalue = function (e, scope) {
  return this.expr(e, scope);
};

Translator.prototype.statement = function (s, scope, indent) {
  var self = this, pad = indent, lines = [];
  switch (s.kind) {
    case "block": {
      var inner = new Scope(scope);
      s.body.forEach(function (x) { lines = lines.concat(self.statement(x, inner, indent)); });
      return lines;
    }
    case "decl":
      s.items.forEach(function (it) {
        var c = own(it.name), wt = wgslType(it.type);
        var init = it.init ? self.expr(it.init, scope) : null;
        scope.vars[it.name] = { c: c, t: it.type };
        if (init) lines.push(pad + "var " + c + ": " + wt + " = " + self.coerce(init, it.type) + ";");
        else lines.push(pad + "var " + c + ": " + wt + ";");
      });
      return lines;
    case "expr": return this.exprStatement(s.e, scope, indent);
    case "if": {
      var cond = this.expr(s.cond, scope).c;
      lines.push(pad + "if (" + cond + ") {");
      lines = lines.concat(this.statement(s.then, new Scope(scope), indent + "  "));
      if (s.other) {
        lines.push(pad + "} else {");
        lines = lines.concat(this.statement(s.other, new Scope(scope), indent + "  "));
      }
      lines.push(pad + "}");
      return lines;
    }
    case "for": {
      var fs = new Scope(scope), init = "", update = "";
      if (s.init) {
        if (s.init.kind === "decl") {
          var it = s.init.items[0];
          if (s.init.items.length !== 1) this.error("one variable per for loop");
          fs.vars[it.name] = { c: own(it.name), t: it.type };
          init = "var " + own(it.name) + ": " + wgslType(it.type) + " = " + this.coerce(this.expr(it.init, scope), it.type);
        } else init = this.exprStatement(s.init.e, fs, "")[0].replace(/;$/, "");
      }
      if (s.update) update = this.exprStatement(s.update, fs, "")[0].replace(/;$/, "");
      lines.push(pad + "for (" + init + "; " + (s.test ? this.expr(s.test, fs).c : "") + "; " + update + ") {");
      lines = lines.concat(this.statement(s.body, new Scope(fs), indent + "  "));
      lines.push(pad + "}");
      return lines;
    }
    case "while": {
      lines.push(pad + "while (" + this.expr(s.cond, scope).c + ") {");
      lines = lines.concat(this.statement(s.body, new Scope(scope), indent + "  "));
      lines.push(pad + "}");
      return lines;
    }
    case "break": return [pad + "break;"];
    case "continue": return [pad + "continue;"];
    case "discard": return [pad + "discard;"];
    case "return": {
      if (!s.e) return [pad + "return;"];
      return [pad + "return " + this.coerce(this.expr(s.e, scope), this.currentReturn) + ";"];
    }
  }
  this.error("unknown statement " + s.kind);
};

/* x as type t: integer literals where floats are wanted get a ".0". */
Translator.prototype.coerce = function (x, t) {
  if (x.lit && t.s === "f" && t.n === 1 && !t.m) return x.c.indexOf(".") < 0 ? x.c + ".0" : x.c;
  return x.c;
};

Translator.prototype.exprStatement = function (e, scope, pad) {
  if (e.kind === "incr") return [pad + this.expr(e.e, scope).c + e.op + ";"];
  if (e.kind === "call") return [pad + this.expr(e, scope).c + ";"];
  if (e.kind !== "assign") return [pad + "_ = " + this.expr(e, scope).c + ";"];
  var target = e.target, value = this.expr(e.value, scope);
  /* WGSL cannot assign to a swizzle of more than one component: assign
   * each component from a temporary. */
  if (target.kind === "member" && target.name.length > 1) {
    var base = this.expr(target.e, scope).c, tmp = "z_tmp" + (this.temp++), out = [pad + "{", pad + "  let " + tmp + " = " + value.c + ";"];
    for (var k = 0; k < target.name.length; k++) {
      var part = value.t.n === 1 ? tmp : tmp + "." + "xyzw"[k];
      out.push(pad + "  " + base + "." + target.name[k] + " " + e.op + " " + part + ";");
    }
    out.push(pad + "}");
    return out;
  }
  var lhs = this.expr(target, scope);
  return [pad + lhs.c + " " + e.op + " " + this.coerce(value, lhs.t) + ";"];
};

/* --- Declarations ---------------------------------------------------- */

var UNIFORM_LAYOUT = {
  /* WGSL's uniform buffer layout: alignment and size, in bytes. */
  1: [4, 4], 2: [8, 8], 3: [16, 12], 4: [16, 16],
};

Translator.prototype.declare = function (decls) {
  var self = this;
  this.uniformSamplers = {};
  this.inputs = [];
  this.outputs = [];
  decls.forEach(function (d) {
    if (d.kind === "func") {
      self.functions[d.name] = { ret: d.ret, params: d.params };
      return;
    }
    if (d.q.uniform) {
      if (d.type.sampler) {
        self.uniformSamplers[d.name] = d;
        return;
      }
      if (self.globals.vars[d.name]) return;
      self.uniforms.push(d);
      var t = d.type.s === "b" ? Object.assign({}, d.type, { s: "u" }) : d.type;
      var c = "U." + own(d.name);
      self.globals.vars[d.name] = { c: d.type.s === "b" ? "(" + c + " != 0u)" : c, t: d.type };
      d.stored = t;
      return;
    }
    if (d.q["in"]) {
      self.inputs.push(d);
      self.globals.vars[d.name] = { c: "z_in." + own(d.name), t: d.type };
      return;
    }
    if (d.q.out) {
      self.outputs.push(d);
      self.globals.vars[d.name] = { c: own(d.name), t: d.type };
      return;
    }
    self.globals.vars[d.name] = { c: own(d.name), t: d.type, global: d };
  });
};

/* The uniform struct, laid out as WGSL lays out uniform buffers. */
Translator.prototype.uniformStruct = function () {
  var offset = 0, fields = [], layout = {};
  var extra = this.options.extraUniforms || [];
  extra.forEach(function (e) { this.uniforms.push({ name: e.name, stored: e.type, type: e.type }); }, this);
  /* Widest alignment first, so the struct needs no padding. */
  function alignOf(u) { var t = u.stored; return t.a || t.m ? 16 : UNIFORM_LAYOUT[t.n][0]; }
  var ordered = this.uniforms.map(function (u, i) { return { u: u, i: i }; });
  ordered.sort(function (a, b) { return alignOf(b.u) - alignOf(a.u) || a.i - b.i; });
  ordered.map(function (o) { return o.u; }).forEach(function (u) {
    var t = u.stored, align, size;
    if (t.m) { align = 16; size = 16 * t.m; }
    else {
      align = UNIFORM_LAYOUT[t.n][0];
      size = UNIFORM_LAYOUT[t.n][1];
    }
    if (t.a) {
      if (t.n !== 4 || t.m) throw new Error("glsl: uniform arrays must be of vec4: " + u.name);
      align = 16;
      size = 16 * t.a;
    }
    offset = Math.ceil(offset / align) * align;
    layout[u.name] = { offset: offset, type: t };
    fields.push("  " + own(u.name) + ": " + wgslType(t) + ",");
    offset += size;
  });
  if (!fields.length) fields.push("  z_pad: vec4f,");
  var total = Math.max(16, Math.ceil(offset / 16) * 16);
  return { fields: fields, layout: layout, size: total };
};

Translator.prototype.func = function (f) {
  var self = this, scope = new Scope(this.globals), lines = [], copies = [];
  var params = f.params.map(function (p) {
    if (p.type.sampler) {
      scope.vars[p.name] = { sampler: true };
      return "t_" + own(p.name) + ": texture_2d<f32>, s_" + own(p.name) + ": sampler";
    }
    if (p.out) {
      scope.vars[p.name] = { c: "(*" + own(p.name) + ")", t: p.type, pointer: own(p.name) };
      return own(p.name) + ": ptr<function, " + wgslType(p.type) + ">";
    }
    /* Parameters are immutable in WGSL: copy each into a variable. */
    scope.vars[p.name] = { c: own(p.name), t: p.type };
    copies.push("  var " + own(p.name) + " = " + own(p.name) + "_in;");
    return own(p.name) + "_in: " + wgslType(p.type);
  });
  var name = f.name === "main" ? "glsl_main" : own(f.name);
  lines.push("fn " + name + "(" + params.join(", ") + ")" + (f.ret.v ? "" : " -> " + wgslType(f.ret)) + " {");
  lines = lines.concat(copies);
  this.currentReturn = f.ret;
  f.body.body.forEach(function (s) { lines = lines.concat(self.statement(s, scope, "  ")); });
  lines.push("}");
  return lines.join("\n");
};

Translator.prototype.globalDecl = function (d) {
  var init = d.init ? this.expr(d.init, this.globals) : null;
  if (!init) return "var<private> " + own(d.name) + ": " + wgslType(d.type) + ";";
  if (d.type.a) return "var<private> " + own(d.name) + ": " + wgslType(d.type) + " = " + init.c + ";";
  return "const " + own(d.name) + ": " + wgslType(d.type) + " = " + this.coerce(init, d.type) + ";";
};

/* --- The module ------------------------------------------------------ */

/* WGSL for a fragment shader, and a vertex shader or null for one
 * triangle over the whole target. options: flipY, for drawing to a
 * canvas; attributes, the vertex shader's attribute names in location
 * order (as gl.js's program() takes them); extraUniforms, more uniforms
 * to put in the buffer, as [{ name, type }] (the translator's own, for
 * flipY: zTargetHeight). */
export function translate(fragment, vertex, options) {
  options = options || {};
  var fragDecls = new Parser(tokenize(fragment)).program();
  var vertDecls = vertex ? new Parser(tokenize(vertex)).program() : null;
  var extra = options.flipY ? [{ name: "zTargetHeight", type: FLOAT }] : [];
  var tr = new Translator({ extraUniforms: extra });
  /* Uniforms of both shaders share one buffer. */
  tr.declare(fragDecls);
  var vtr = null;
  if (vertDecls) {
    vtr = new Translator({});
    vtr.declare(vertDecls);
    vtr.uniforms.forEach(function (u) {
      if (!tr.uniforms.some(function (x) { return x.name === u.name; })) {
        tr.uniforms.push(u);
        tr.globals.vars[u.name] = vtr.globals.vars[u.name];
      }
    });
    vtr.uniforms = tr.uniforms;
  }
  var struct = tr.uniformStruct();
  var head = ["struct Uniforms {"].concat(struct.fields, ["};", "@group(0) @binding(0) var<uniform> U: Uniforms;"]);

  /* Varyings: the vertex shader's outputs, in the order it declares them. */
  var varyings = vertDecls ? vtr.outputs : [];
  var varyingStruct = varyings.length ? ["struct Varyings {", "  @builtin(position) position: vec4f,"].concat(varyings.map(function (v, i) {
    return "  " + (v.q.flat ? "@interpolate(flat) " : "") + "@location(" + i + ") " + own(v.name) + ": " + wgslType(v.type) + ",";
  }), ["};"]) : [];

  /* The fragment shader. */
  var frag = [], fragOutputs = tr.outputs;
  frag.push("var<private> gl_FragCoord: vec4f;");
  fragOutputs.forEach(function (o) { frag.push("var<private> " + own(o.name) + ": " + wgslType(o.type) + ";"); });
  fragDecls.forEach(function (d) {
    if (d.kind === "global" && !d.q.uniform && !d.q["in"] && !d.q.out) frag.push(tr.globalDecl(d));
  });
  var fragFuncs = fragDecls.filter(function (d) { return d.kind === "func"; }).map(function (f) { return tr.func(f); });
  /* Inputs of the fragment shader are read from the varyings struct. */
  tr.inputs.forEach(function (d) {
    if (!varyings.some(function (v) { return v.name === d.name; })) throw new Error("glsl: input " + d.name + " has no vertex output");
  });
  var locations = fragOutputs.map(function (o, i) { return o.q.location !== undefined ? o.q.location : i; });
  var outStruct = ["struct FragOut {"].concat(fragOutputs.map(function (o, i) {
    return "  @location(" + locations[i] + ") " + own(o.name) + ": " + wgslType(o.type) + ",";
  }), ["};"]);
  var inParam = varyings.length ? "z_in: Varyings" : "@builtin(position) z_position: vec4f";
  var position = varyings.length ? "z_in.position" : "z_position";
  var fragEntry = ["@fragment", "fn fs_main(" + inParam + ") -> FragOut {",
    options.flipY ? "  gl_FragCoord = vec4f(" + position + ".x, U.z_zTargetHeight - " + position + ".y, " + position + ".zw);" : "  gl_FragCoord = " + position + ";"];
  if (varyings.length) fragEntry.push("  z_input = z_in;");
  fragEntry.push("  glsl_main();", "  return FragOut(" + fragOutputs.map(function (o) { return own(o.name); }).join(", ") + ");", "}");
  if (varyings.length) frag.unshift("var<private> z_input: Varyings;");

  /* The vertex shader. */
  var vert = [];
  if (vertDecls) {
    var attributes = options.attributes || [];
    vert.push("var<private> gl_VertexID: u32;", "var<private> gl_Position: vec4f;");
    vtr.globals.vars.gl_Position = { c: "gl_Position", t: vecOf("f", 4) };
    vtr.outputs.forEach(function (o) {
      vert.push("var<private> " + own(o.name) + ": " + wgslType(o.type) + ";");
    });
    var attrInputs = vtr.inputs.map(function (d) {
      var loc = attributes.indexOf(d.name);
      if (loc < 0) throw new Error("glsl: attribute " + d.name + " not given");
      return { d: d, loc: loc };
    });
    attrInputs.forEach(function (a) { vtr.globals.vars[a.d.name] = { c: "z_attr_" + a.d.name, t: a.d.type }; vert.push("var<private> z_attr_" + a.d.name + ": " + wgslType(a.d.type) + ";"); });
    /* Both shaders go in one module: a constant both declare the same
     * way (see glslConsts() in gl.js) is declared once. */
    vertDecls.forEach(function (d) {
      if (d.kind !== "global" || d.q.uniform || d.q["in"] || d.q.out) return;
      var decl = vtr.globalDecl(d);
      if (frag.indexOf(decl) < 0) vert.push(decl);
    });
    vertDecls.filter(function (d) { return d.kind === "func"; }).forEach(function (f) {
      vert.push(vtr.func(f).replace("fn glsl_main(", "fn glsl_vertex_main("));
    });
    var vparams = ["@builtin(vertex_index) z_vi: u32"].concat(attrInputs.map(function (a) {
      return "@location(" + a.loc + ") z_a_" + a.d.name + ": " + wgslType(a.d.type);
    }));
    vert.push("@vertex", "fn vs_main(" + vparams.join(", ") + ") -> Varyings {", "  gl_VertexID = z_vi;");
    attrInputs.forEach(function (a) { vert.push("  z_attr_" + a.d.name + " = z_a_" + a.d.name + ";"); });
    vert.push("  glsl_vertex_main();", "  var z_out: Varyings;", "  z_out.position = vec4f(gl_Position.x, -gl_Position.y, gl_Position.zw);");
    varyings.forEach(function (v) { vert.push("  z_out." + own(v.name) + " = " + own(v.name) + ";"); });
    vert.push("  return z_out;", "}");
  } else {
    vert.push("@vertex", "fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {",
      "  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);", "}");
  }

  /* Textures: binding 0 is the uniforms; each texture then has its own,
   * and its sampler the next, where it is sampled. */
  var binding = 1, textures = tr.textures.map(function (t) {
    var entry = { name: t.name, sampled: t.sampled, texture: binding++ };
    if (t.sampled) entry.sampler = binding++;
    return entry;
  });
  var texDecls = [];
  textures.forEach(function (t) {
    texDecls.push("@group(0) @binding(" + t.texture + ") var t_" + t.name + ": texture_2d<f32>;");
    if (t.sampled) texDecls.push("@group(0) @binding(" + t.sampler + ") var s_" + t.name + ": sampler;");
  });

  var code = head.concat(varyingStruct, texDecls, outStruct, frag, fragFuncs, fragEntry, vert).join("\n");
  /* The fragment shader's inputs are read through z_input. */
  code = code.replace(/\bz_in\.z_/g, "z_input.z_");
  return {
    code: code,
    uniforms: struct.layout,
    uniformSize: struct.size,
    textures: textures,
    outputs: fragOutputs.map(function (o, i) { return { name: o.name, location: locations[i] }; }),
    attributes: vertDecls ? vtr.inputs.map(function (d) { return { name: d.name, location: (options.attributes || []).indexOf(d.name), type: d.type }; }) : [],
  };
}
