// AXIOM browser runtime. Executes compiled behaviour only: it never sees source, never evaluates
// strings as code and never writes markup from strings. Contract: runtime/AXIOM-RUNTIME-DESIGN.md.

/** @typedef {{ remove(): void, place(parent: Node, before: Node | null): void, first(): Node | null }} Part */
/** @typedef {{ updates: (() => void)[], parts: Part[] }} Block */
/** @typedef {(parent: Node, before: Node | null, block: Block) => void} View */
/** @typedef {{ transition: string, args: unknown[], run: (writes: Record<string, any>, effects: Effect[]) => void | false }} Event */
/** @typedef {["request", Resource, unknown[]] | ["navigate", string]} Effect */
/** @typedef {{ name: string, method: string, url: (...a: any[]) => string, body?: (...a: any[]) => unknown, shape: any, success?: (v: any) => Event, failure?: (e: any) => Event, pending?: AbortController }} Resource */
/** @typedef {{ path: ({ literal: string } | { param: string })[], title: (...p: string[]) => string, enter: (...p: string[]) => Event[], body: (...p: string[]) => View[] }} Page */

/** Committed application state, keyed by cell id. Only `step` and `settle` write to it. @type {Record<string, any>} */
export const state = {};

// ---- views -----------------------------------------------------------------------------------

/** @param {Node} node @returns {Part} */
const nodePart = (node) => ({
  remove: () => /** @type {ChildNode} */ (node).remove(),
  place: (parent, before) => void parent.insertBefore(node, before),
  first: () => node,
});

/** @param {View[]} views @param {Node} parent @param {Node | null} before @returns {Block} */
function mount(views, parent, before) {
  /** @type {Block} */
  const block = { updates: [], parts: [] };
  for (const view of views) view(parent, before, block);
  return block;
}
/** @param {Block} block */
const refresh = (block) => {
  for (const update of block.updates) update();
};
/** @param {Block} block */
const unmount = (block) => {
  for (const part of block.parts) part.remove();
};
/** @param {Block} block */
const firstOf = (block) => {
  for (const part of block.parts) {
    const node = part.first();
    if (node) return node;
  }
  return null;
};

/** @param {string | number | (() => string | number)} value @returns {View} */
export const text = (value) => (parent, before, block) => {
  const node = document.createTextNode(typeof value === "function" ? "" : String(value));
  parent.insertBefore(node, before);
  block.parts.push(nodePart(node));
  if (typeof value !== "function") return;
  const update = () => {
    const next = String(value());
    if (node.data !== next) node.data = next;
  };
  update();
  block.updates.push(update);
};

/** Attributes whose live value is a DOM property that user input can change. */
const PROPERTIES = new Set(["value", "checked", "disabled"]);

/** @param {any} element @param {string} name @param {any} value */
function setAttribute(element, name, value) {
  if (PROPERTIES.has(name)) {
    if (element[name] !== value) element[name] = value;
  } else if (value === null || value === false) element.removeAttribute(name);
  else if (element.getAttribute(name) !== String(value)) element.setAttribute(name, String(value));
}

/**
 * @param {string} tag @param {Record<string, any>} attributes
 * @param {Record<string, (e: any) => Event>} events @param {View[]} children @returns {View}
 */
export const element = (tag, attributes, events, children) => (parent, before, block) => {
  const node = document.createElement(tag);
  const inner = mount(children, node, null);
  block.updates.push(...inner.updates);
  for (const [name, value] of Object.entries(attributes)) {
    if (typeof value !== "function") setAttribute(node, name, value);
    else {
      const update = () => setAttribute(node, name, value());
      update();
      block.updates.push(update);
    }
  }
  for (const [name, handler] of Object.entries(events)) {
    node.addEventListener(name, (e) => {
      if (name === "submit") e.preventDefault();
      dispatch(handler(e));
    });
  }
  parent.insertBefore(node, before);
  block.parts.push(nodePart(node));
};

/** @param {(id: string) => View} build @returns {View} */
export const withId = (build) => (parent, before, block) => build(`ax-${++lastId}`)(parent, before, block);
let lastId = 0;

/** @param {() => string} path @param {Record<string, any>} attributes @param {View[]} children @returns {View} */
export const link = (path, attributes, children) => (parent, before, block) => {
  element("a", { ...attributes, href: path }, {}, children)(parent, before, block);
  const node = /** @type {Element} */ (before ? before.previousSibling : parent.lastChild);
  node.addEventListener("click", (event) => {
    const e = /** @type {MouseEvent} */ (event);
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    drain(() => navigate(path()));
  });
};

/**
 * @param {Record<string, any>} attributes @param {() => any[]} options @param {(v: any) => string} label
 * @param {() => any} value @param {(v: any) => Event} changed @returns {View}
 */
export const select = (attributes, options, label, value, changed) => (parent, before, block) => {
  /** @type {any[]} */
  let current = [];
  element("select", attributes, { change: (e) => changed(current[e.target.selectedIndex]) }, [])(parent, before, block);
  const node = /** @type {HTMLSelectElement} */ (before ? before.previousSibling : parent.lastChild);
  const update = () => {
    const next = options();
    const labels = next.map(label);
    if (labels.length !== node.options.length || labels.some((l, i) => node.options[i]?.text !== l)) {
      node.replaceChildren(...labels.map((l) => new Option(l)));
    }
    current = next;
    const selected = value();
    const index = next.findIndex((o) => equal(o, selected));
    if (node.selectedIndex !== index) node.selectedIndex = index;
  };
  update();
  block.updates.push(update);
};

/**
 * Shows one of several arms. An arm is rebuilt only when the choice changes.
 * @param {() => any} read @param {(v: any) => number} choose @param {((v: () => any) => View[])[]} arms @returns {View}
 */
export const branch = (read, choose, arms) => (parent, before, outer) => {
  const end = document.createComment("");
  parent.insertBefore(end, before);
  /** @type {any} */
  let value;
  let index = -1;
  /** @type {Block} */
  let block = { updates: [], parts: [] };
  const update = () => {
    value = read();
    const next = choose(value);
    if (next === index) return refresh(block);
    unmount(block);
    index = next;
    block = mount(/** @type {any} */ (arms[next])(() => value), /** @type {Node} */ (end.parentNode), end);
  };
  update();
  outer.updates.push(update);
  outer.parts.push(container(end, () => [block]));
};

/** @param {ChildNode} end @param {() => Block[]} blocks @returns {Part} */
const container = (end, blocks) => ({
  remove() {
    blocks().forEach(unmount);
    end.remove();
  },
  place(parent, before) {
    for (const block of blocks()) for (const part of block.parts) part.place(parent, before);
    parent.insertBefore(end, before);
  },
  first() {
    for (const block of blocks()) {
      const node = firstOf(block);
      if (node) return node;
    }
    return end;
  },
});

/**
 * Keyed list. A row keeps its DOM nodes while its key survives; the n-th occurrence of a repeated
 * key is matched with the n-th occurrence in the previous list.
 * @param {() => any[]} read @param {(item: any) => string | number} key @param {(item: () => any) => View[]} body @returns {View}
 */
export const each = (read, key, body) => (parent, before, outer) => {
  /** @typedef {{ item: any, block: Block }} Row */
  const end = document.createComment("");
  parent.insertBefore(end, before);
  /** @type {any[] | undefined} */
  let list;
  /** @type {Map<string, Row>} */
  let rows = new Map();
  const update = () => {
    const next = read();
    if (next === list) return [...rows.values()].forEach((r) => refresh(r.block));
    list = next;
    const host = /** @type {Node} */ (end.parentNode);
    /** @type {Map<string, any>} */
    const keyed = new Map();
    /** @type {Map<string | number, number>} */
    const seen = new Map();
    for (const item of next) {
      const k = key(item);
      const n = seen.get(k) ?? 0;
      seen.set(k, n + 1);
      keyed.set(`${n}:${k}`, item);
    }
    for (const [k, row] of rows) if (!keyed.has(k)) unmount(row.block);
    const old = [...rows].filter(([k]) => keyed.has(k)).map(([, row]) => row);
    /** @type {Set<Row>} */
    const placed = new Set();
    /** @type {Map<string, Row>} */
    const result = new Map();
    let cursor = 0;
    for (const [k, item] of keyed) {
      while (cursor < old.length && placed.has(/** @type {Row} */ (old[cursor]))) cursor++;
      const here = old[cursor];
      const before = (here && firstOf(here.block)) ?? end;
      let row = rows.get(k);
      if (row) {
        row.item = item;
        refresh(row.block);
        if (row !== here) for (const part of row.block.parts) part.place(host, before);
      } else {
        /** @type {Row} */
        const created = { item, block: { updates: [], parts: [] } };
        created.block = mount(body(() => created.item), host, before);
        row = created;
      }
      placed.add(row);
      result.set(k, row);
    }
    rows = result;
  };
  update();
  outer.updates.push(update);
  outer.parts.push(container(end, () => [...rows.values()].map((r) => r.block)));
};

// ---- state and events ------------------------------------------------------------------------

/**
 * A derived cell: recomputed on read when one of the cells it depends on has a new value.
 * @template T @param {() => unknown[]} inputs @param {() => T} compute @returns {() => T}
 */
export const derive = (inputs, compute) => {
  /** @type {unknown[] | undefined} */
  let previous;
  /** @type {T} */
  let value;
  return () => {
    const next = inputs();
    if (!previous || next.some((v, i) => !Object.is(v, previous?.[i]))) {
      value = compute();
      previous = next;
    }
    return value;
  };
};

/** @param {string} name @param {(...args: any[]) => Event["run"]} body @returns {(...args: any[]) => Event} */
export const transition = (name, body) => (...args) => ({ transition: name, args, run: body(...args) });

/** @type {Event[]} */
const queue = [];
let draining = false;
/** Transitions always terminate, but `on enter` can navigate; this bounds a redirect cycle. */
const MAX_EVENTS = 1000;

/** @param {Event} event */
export const dispatch = (event) => drain(() => queue.push(event));

/** Runs `action`, then every queued event to completion, then updates the view once. @param {() => void} action */
function drain(action) {
  if (draining) return action();
  draining = true;
  try {
    guard("effect", action);
    let remaining = MAX_EVENTS;
    for (let event = queue.shift(); event; event = queue.shift()) {
      if (remaining-- === 0) {
        queue.length = 0;
        console.error(`AXIOM: stopped after ${MAX_EVENTS} events in one update; pages are redirecting to each other`);
        break;
      }
      step(event);
    }
    guard("view", render, showFailure);
  } finally {
    draining = false;
  }
}

/** Applies one transition atomically: all of its writes, or none. @param {Event} event */
function step(event) {
  /** @type {Record<string, any>} */
  const writes = {};
  /** @type {Effect[]} */
  const effects = [];
  let accepted = false;
  guard(`transition ${event.transition}`, () => {
    accepted = event.run(writes, effects) !== false;
  });
  if (!accepted) return;
  Object.assign(state, writes);
  for (const effect of effects) {
    guard("effect", () => (effect[0] === "request" ? request(effect[1], effect[2]) : navigate(effect[1])));
  }
}

/** @param {string} where @param {() => void} action @param {() => void} [recover] */
function guard(where, action, recover) {
  try {
    action();
  } catch (error) {
    console.error(`AXIOM: ${where} failed`, error);
    recover?.();
  }
}

// ---- resources -------------------------------------------------------------------------------

/** @param {Resource} spec @returns {Resource} */
export const resource = (spec) => {
  state[spec.name] = "idle";
  return spec;
};

/** Starts a request, superseding one still in flight for the same resource. @param {Resource} r @param {unknown[]} args */
function request(r, args) {
  r.pending?.abort();
  const controller = new AbortController();
  r.pending = controller;
  state[r.name] = "loading";
  load(r, args, controller.signal).then(
    (value) => settle(r, controller, { variant: "ready", value }, () => r.success?.(value)),
    (reason) => {
      const error = reason instanceof Failure ? reason.error : "Network";
      settle(r, controller, { variant: "failed", error }, () => r.failure?.(error));
    },
  );
}

/** @param {Resource} r @param {AbortController} controller @param {any} status @param {() => Event | undefined} event */
function settle(r, controller, status, event) {
  if (r.pending !== controller) return;
  drain(() => {
    state[r.name] = status;
    const next = event();
    if (next) queue.push(next);
  });
}

class Failure extends Error {
  /** @param {unknown} error */
  constructor(error) {
    super("request failed");
    this.error = error;
  }
}

/** @param {Resource} r @param {unknown[]} args @param {AbortSignal} signal */
async function load(r, args, signal) {
  /** @type {RequestInit} */
  const init = { method: r.method, signal, headers: { accept: "application/json" } };
  if (r.body) {
    init.body = JSON.stringify(r.body(...args));
    init.headers = { accept: "application/json", "content-type": "application/json" };
  }
  const response = await fetch(r.url(...args), init);
  if (!response.ok) throw new Failure({ variant: "Status", code: response.status });
  const body = await response.text();
  /** @type {unknown} */
  let json = null;
  try {
    if (body !== "") json = JSON.parse(body);
    return decode(r.shape, json, "response");
  } catch (error) {
    throw error instanceof Failure ? error : new Failure({ variant: "Decode", path: "response" });
  }
}

/** Record and enum shapes, by name. @type {Record<string, any>} */
let shapes = {};

/** Rebuilds `value` as a well-typed AXIOM value, or fails naming the offending path. @param {any} shape @param {any} value @param {string} path @returns {any} */
function decode(shape, value, path) {
  const reject = () => new Failure({ variant: "Decode", path });
  const isObject = typeof value === "object" && value !== null && !Array.isArray(value);
  /** @param {Record<string, any>} fields */
  const read = (fields) =>
    Object.fromEntries(Object.entries(fields).map(([k, s]) => [k, decode(s, Object.hasOwn(value, k) ? value[k] : undefined, `${path}.${k}`)]));
  if (typeof shape === "string") {
    if (typeof value !== (shape === "text" ? "string" : shape)) throw reject();
    return value;
  }
  if (shape.list) {
    if (!Array.isArray(value)) throw reject();
    return value.map((v, i) => decode(shape.list, v, `${path}[${i}]`));
  }
  if (shape.optional) return value === undefined || value === null ? null : decode(shape.optional, value, path);
  const definition = shapes[shape.ref];
  if (definition.record) {
    if (!isObject) throw reject();
    return read(definition.record);
  }
  const tag = isObject && Object.hasOwn(value, "variant") ? value.variant : value;
  if (typeof tag !== "string" || !Object.hasOwn(definition.enum, tag)) throw reject();
  const fields = definition.enum[tag];
  if (Object.keys(fields).length === 0) return tag;
  if (!isObject) throw reject();
  return { variant: tag, ...read(fields) };
}

// ---- navigation ------------------------------------------------------------------------------

/** @type {Page[]} */
let pages = [];
/** @type {HTMLElement} */
let root;
/** @type {{ block: Block, title: () => string } | undefined} */
let current;

/** @param {string} pathname @returns {{ page: Page, params: string[] } | undefined} */
function resolve(pathname) {
  const parts = pathname.replace(/\/$/, "").split("/").slice(1);
  for (const page of pages) {
    if (page.path.length !== parts.length) continue;
    /** @type {string[]} */
    const params = [];
    try {
      const matches = page.path.every((segment, i) => {
        const part = decodeURIComponent(/** @type {string} */ (parts[i]));
        if ("literal" in segment) return segment.literal === part;
        params.push(part);
        return part !== "";
      });
      if (matches) return { page, params };
    } catch {
      return undefined; // malformed percent-encoding matches no page
    }
  }
  return undefined;
}

/** @param {string} path */
function navigate(path) {
  history.pushState(null, "", path);
  open(true);
}

/** @param {boolean} moveFocus */
const open = (moveFocus) => guard("view", () => show(moveFocus), showFailure);

/** Replaces the page with the one for the current location. @param {boolean} moveFocus */
function show(moveFocus) {
  if (current) unmount(current.block);
  current = undefined;
  root.replaceChildren();
  const found = resolve(location.pathname);
  const views = found ? found.page.body(...found.params) : [element("main", {}, {}, [element("h1", {}, {}, [text("Page not found")])])];
  const title = () => (found ? found.page.title(...found.params) : "Page not found");
  current = { block: mount(views, root, null), title };
  if (found) queue.push(...found.page.enter(...found.params));
  if (!moveFocus) return;
  scrollTo(0, 0);
  const target = root.querySelector("h1") ?? root;
  target.setAttribute("tabindex", "-1");
  /** @type {HTMLElement} */ (target).focus({ preventScroll: true });
}

function render() {
  if (!current) return;
  const focused = /** @type {HTMLElement | null} */ (document.activeElement);
  refresh(current.block);
  // Moving a row in the document blurs it; give focus back if the element survived.
  if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
  const title = current.title();
  if (document.title !== title) document.title = title;
}

/** Last resort for a defect in the compiler or runtime; the application stays navigable. */
function showFailure() {
  current = undefined;
  root.replaceChildren();
  mount([element("p", { role: "alert" }, {}, [text("This page could not be displayed.")])], root, null);
}

/** @param {{ pages: Page[], shapes: Record<string, any> }} app */
export function start(app) {
  pages = app.pages;
  shapes = app.shapes;
  root = /** @type {HTMLElement} */ (document.getElementById("app"));
  addEventListener("popstate", () => drain(() => open(true)));
  drain(() => open(false));
}

// ---- language operations ---------------------------------------------------------------------

/** Structural equality over data values. @param {any} a @param {any} b @returns {boolean} */
export function equal(a, b) {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && equal(a[k], b[k]));
}

/** @param {any} v */
export const tag = (v) => (typeof v === "string" ? v : v.variant);

/** One URL path or query component. `.` and `..` would be rewritten by URL parsing, so they are refused. @param {string | number} v */
export const urlPart = (v) => {
  const part = encodeURIComponent(String(v));
  if (part === "." || part === "..") throw new Error("a URL component cannot be '.' or '..'");
  return part;
};

/** @type {Record<string, (...args: any[]) => any>} */
export const ops = {
  listLength: (l) => l.length,
  listIsEmpty: (l) => l.length === 0,
  listFirst: (l) => (l.length > 0 ? l[0] : null),
  textLength: (t) => [...t].length,
  textIsEmpty: (t) => t === "",
  isSome: (o) => o !== null,
  isLoading: (r) => r === "loading",
  trim: (t) => t.trim(),
  lower: (t) => t.toLowerCase(),
  upper: (t) => t.toUpperCase(),
  textContains: (t, part) => t.includes(part),
  startsWith: (t, part) => t.startsWith(part),
  toNumber: (t) => (/^\s*-?\d+(\.\d+)?\s*$/.test(t) ? Number(t) : null),
  round: (n) => Math.round(n),
  mod: (n, d) => n - d * Math.floor(n / d),
  fixed: (n, digits) => n.toFixed(Math.min(20, Math.max(0, Math.trunc(digits) || 0))),
  or: (o, fallback) => o ?? fallback,
  remoteOr: (r, fallback) => (r.variant === "ready" ? r.value : fallback),
  where: (l, f) => l.filter(/** @param {any} x */ (x) => f(x)),
  any: (l, f) => l.some(/** @param {any} x */ (x) => f(x)),
  all: (l, f) => l.every(/** @param {any} x */ (x) => f(x)),
  find: (l, f) => l.find(/** @param {any} x */ (x) => f(x)) ?? null,
  map: (l, f) => l.map(/** @param {any} x */ (x) => f(x)),
  sum: (l, f) => l.reduce(/** @param {number} n @param {any} x */ (n, x) => n + f(x), 0),
  sortBy: (l, f) =>
    l.map(/** @param {any} x */ (x) => [f(x), x])
      .sort(/** @param {any} a @param {any} b */ (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map(/** @param {any} p */ (p) => p[1]),
  append: (l, x) => [...l, x],
  listConcat: (a, b) => [...a, ...b],
  take: (l, n) => l.slice(0, Math.max(0, Math.trunc(n))),
  reverse: (l) => [...l].reverse(),
  listContains: (l, x) => l.some(/** @param {any} y */ (y) => equal(x, y)),
};
