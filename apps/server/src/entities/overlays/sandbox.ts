import nunjucks from 'nunjucks';

/**
 * Keeps user-written templates away from the server's JavaScript. Nunjucks is not a sandbox, and there are two ways
 * out of it:
 *
 * - at run time, through inherited members (`range.constructor("…")` is `Function`);
 * - at compile time, because it pastes template names unescaped into the JavaScript it generates.
 *
 * Importing this module patches both for every environment in the process. `hardenEnvironment` closes the lookup tables
 * of one environment. An upgrade of nunjucks must be checked against `sandbox.test.ts` and its compiler again.
 */

interface Node {
  lineno: number;
  colno: number;
  value?: unknown;
  children?: Node[];
  iterFields(visit: (value: unknown) => void): void;
}
type NodeType = abstract new (...args: never[]) => Node;

interface Context {
  ctx: object;
  env: { globals: object };
  lookup(name: string): unknown;
}

interface Internals {
  parser: { parse(src: string, extensions?: unknown, opts?: unknown): Node };
  nodes: Record<
    | 'Node'
    | 'Symbol'
    | 'Literal'
    | 'Array'
    | 'Pair'
    | 'Dict'
    | 'For'
    | 'Macro'
    | 'Import'
    | 'FromImport'
    | 'Set'
    | 'Filter'
    | 'Is'
    | 'FunCall',
    NodeType
  >;
  compiler: { Compiler: { prototype: { _getNodeName(node: Node): string } } };
  runtime: {
    SafeString: abstract new (...args: never[]) => unknown;
    memberLookup(obj: unknown, key: unknown): unknown;
    contextOrFrameLookup(
      context: Context,
      frame: { lookup(name: string): unknown },
      name: string,
    ): unknown;
  };
  lib: { TemplateError: new (message: string, lineno: number, colno: number) => Error };
}

const { parser, nodes, compiler, runtime, lib } = nunjucks as unknown as Internals;

const BLOCKED_MEMBERS = new Set([
  'constructor',
  'prototype',
  '__proto__',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
]);

const IDENTIFIER = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*$/u;

// Names at compile time

/** A name as the compiler may paste it: an identifier, or the dotted name of a filter. */
const isName = (value: unknown): boolean =>
  typeof value === 'string' && value.split('.').every((part) => IDENTIFIER.test(part));

/** A plain boolean, not a type guard: every node is the same `Node` to TypeScript. */
const isA = (node: unknown, type: NodeType): boolean => node instanceof type;

const isSymbol = (node: unknown): boolean => isA(node, nodes.Symbol);

/** The keys of a macro's defaults, which may be written as a dict. */
const hasSymbolKeys = (dict: Node): boolean =>
  (dict.children ?? []).every((pair) => isSymbol((pair as unknown as { key: Node }).key));

/** A test's name: `is odd`, `is divisibleby(3)`, or the keywords `is null` / `is true`. */
function isTestName(node: unknown): boolean {
  if (isSymbol(node)) return true;
  if (isA(node, nodes.Literal)) {
    const { value } = node as Node;
    return value === null || typeof value === 'boolean';
  }
  if (isA(node, nodes.FunCall)) return isTestName((node as unknown as { name: Node }).name);
  return false;
}

/**
 * Whether every place the compiler writes a name into its code holds a plain name. The parser also lets an expression
 * (a string, say) stand in several of them.
 */
function namesAreSafe(node: Node): boolean {
  const n = node as unknown as Record<string, unknown>;
  if (isA(node, nodes.Symbol)) return isName(node.value);
  if (isA(node, nodes.For)) {
    const name = n.name as Node;
    return isSymbol(name) || (isA(name, nodes.Array) && name.children!.every(isSymbol));
  }
  if (isA(node, nodes.Macro)) {
    const args = (n.args as Node).children ?? [];
    return (
      isSymbol(n.name) &&
      args.every((arg, i) =>
        i === args.length - 1 && isA(arg, nodes.Dict) ? hasSymbolKeys(arg) : isSymbol(arg),
      )
    );
  }
  if (isA(node, nodes.Import)) return isSymbol(n.target);
  if (isA(node, nodes.FromImport)) {
    return (n.names as Node).children!.every((name) =>
      isA(name, nodes.Pair)
        ? isSymbol((name as unknown as { key: Node }).key) && isSymbol(name.value)
        : isSymbol(name),
    );
  }
  if (isA(node, nodes.Set)) return (n.targets as Node[]).every(isSymbol);
  if (isA(node, nodes.Filter)) return isSymbol(n.name);
  if (isA(node, nodes.Is)) return isTestName(n.right);
  return true;
}

function checkNames(node: Node): void {
  if (!namesAreSafe(node)) {
    throw new lib.TemplateError('invalid name', node.lineno + 1, node.colno + 1);
  }
  const visit = (value: unknown): void => {
    if (isA(value, nodes.Node)) checkNames(value as Node);
    else if (globalThis.Array.isArray(value)) value.forEach(visit);
  };
  node.iterFields(visit);
}

const parse = parser.parse;
parser.parse = (src, extensions, opts) => {
  const root = parse(src, extensions, opts);
  checkNames(root);
  return root;
};

// The one other text the compiler pastes: what a call is named in its error message, which may quote a string.
const getNodeName = compiler.Compiler.prototype._getNodeName;
compiler.Compiler.prototype._getNodeName = function (node) {
  return getNodeName.call(this, node).replace(/[^\p{ID_Continue}$ .()[\]-]/gu, '?');
};

// Members at run time

/** The built-in prototype whose methods a value may use; objects get their own properties only. */
function builtinsOf(obj: unknown): object | null {
  if (typeof obj === 'string' || obj instanceof runtime.SafeString) return String.prototype;
  if (typeof obj === 'number') return Number.prototype;
  return globalThis.Array.isArray(obj) ? globalThis.Array.prototype : null;
}

runtime.memberLookup = (obj, key) => {
  if (obj === undefined || obj === null || typeof obj === 'function') return undefined;
  // Read the key once: a template can hand in an object whose toString answers differently each time.
  const name = String(key);
  if (BLOCKED_MEMBERS.has(name)) return undefined;
  const builtins = builtinsOf(obj);
  if (!Object.hasOwn(Object(obj), name) && !(builtins && Object.hasOwn(builtins, name))) {
    return undefined;
  }
  const value = (obj as Record<string, unknown>)[name];
  if (typeof value !== 'function') return value;
  return (...args: unknown[]) => value.apply(obj, args);
};

// A bare `{{ constructor }}` would otherwise find the one every context object inherits.
runtime.contextOrFrameLookup = (context, frame, name) => {
  const local = frame.lookup(name);
  if (local !== undefined) return local;
  if (!Object.hasOwn(context.ctx, name) && !(name in context.env.globals)) return undefined;
  return context.lookup(name);
};

/** Leaves an environment's globals, filters and tests with no inherited names (`x | constructor`). */
export function hardenEnvironment<T extends object>(env: T): T {
  const tables = env as Record<string, object>;
  for (const table of ['globals', 'filters', 'tests', 'extensions']) {
    tables[table] = Object.assign(Object.create(null) as object, tables[table]);
  }
  // `join` and `sum` read their attribute directly, past `memberLookup`.
  const filters = tables.filters as Record<string, (...args: unknown[]) => unknown>;
  for (const [name, attributeAt] of [
    ['join', 2],
    ['sum', 1],
  ] as const) {
    const filter = filters[name];
    filters[name] = function (this: unknown, ...args: unknown[]) {
      // The filter gets the string that was checked, not the template's object to read again.
      if (args[attributeAt]) args[attributeAt] = String(args[attributeAt]);
      if (BLOCKED_MEMBERS.has(args[attributeAt] as string)) return '';
      return filter.apply(this, args);
    };
  }
  return env;
}
