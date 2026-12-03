/** JSON-only journal deltas. Arrays are replaced as a unit by the producer. */
export type StateDeltaOperation =
  | { op: "set"; path: (string | number)[]; value: unknown }
  | { op: "delete"; path: (string | number)[] };

const forbidden = new Set(["__proto__", "prototype", "constructor"]);
const own = (object: object, key: PropertyKey) =>
  Object.prototype.hasOwnProperty.call(object, key);
const record = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
function fail(reason: string): never {
  throw Error(`state-delta-invalid: ${reason}`);
}

/** Validate while cloning, with iterative ancestor tracking (no JS recursion limit).
 * Shared acyclic objects are valid JSON and become independent copies.
 */
function copyJson(value: unknown): unknown {
  const root: Record<string, unknown> = {};
  type Task =
    | {
        source: unknown;
        target: Record<string, unknown> | unknown[];
        key: string | number;
      }
    | { leave: object };
  const tasks: Task[] = [{ source: value, target: root, key: "value" }];
  const ancestors = new Set<object>();
  while (tasks.length) {
    const task = tasks.pop()!;
    if ("leave" in task) {
      ancestors.delete(task.leave);
      continue;
    }
    const { source, target, key } = task;
    const put = (v: unknown) => {
      (target as Record<string | number, unknown>)[key] = v;
    };
    if (
      source === null ||
      typeof source === "string" ||
      typeof source === "boolean"
    ) {
      put(source);
      continue;
    }
    if (typeof source === "number") {
      if (!Number.isFinite(source)) fail("nonfinite number");
      put(source);
      continue;
    }
    if (typeof source !== "object") fail("JSON types only");
    if (ancestors.has(source)) fail("cyclic value");
    const array = Array.isArray(source),
      prototype = Object.getPrototypeOf(source);
    if (
      prototype !== (array ? Array.prototype : Object.prototype) &&
      !(prototype === null && !array)
    )
      fail("non-JSON object prototype");
    const destination: Record<string, unknown> | unknown[] = array ? [] : {};
    put(destination);
    ancestors.add(source);
    tasks.push({ leave: source });
    const keys = Reflect.ownKeys(source);
    if (array && keys.length !== source.length + 1)
      fail("sparse array or extra array properties");
    for (const childKey of keys) {
      if (typeof childKey !== "string") fail("symbol key");
      if (forbidden.has(childKey)) fail("forbidden key");
      if (array && childKey === "length") continue;
      const descriptor = Object.getOwnPropertyDescriptor(source, childKey)!;
      if (!descriptor.enumerable || !("value" in descriptor))
        fail("non-JSON property descriptor");
      if (
        array &&
        (!/^(0|[1-9][0-9]*)$/.test(childKey) ||
          Number(childKey) >= source.length)
      )
        fail("invalid array key");
      tasks.push({
        source: descriptor.value,
        target: destination,
        key: array ? Number(childKey) : childKey,
      });
    }
  }
  return root.value;
}

function equalJson(a: unknown, b: unknown) {
  const pending: [unknown, unknown][] = [[a, b]];
  while (pending.length) {
    const [left, right] = pending.pop()!;
    if (left === right) continue;
    if (
      left === null ||
      right === null ||
      typeof left !== "object" ||
      typeof right !== "object" ||
      Array.isArray(left) !== Array.isArray(right)
    )
      return false;
    const l = left as Record<string, unknown>,
      r = right as Record<string, unknown>;
    const keys = Object.keys(l);
    if (keys.length !== Object.keys(r).length) return false;
    for (const key of keys) {
      if (!own(r, key)) return false;
      pending.push([l[key], r[key]]);
    }
  }
  return true;
}

export function diffState(
  before: unknown,
  after: unknown,
): StateDeltaOperation[] {
  const a = copyJson(before),
    b = copyJson(after),
    operations: StateDeltaOperation[] = [];
  const tasks: {
    before: unknown;
    after: unknown;
    path: (string | number)[];
  }[] = [{ before: a, after: b, path: [] }];
  const append = (operation: StateDeltaOperation) => {
    if (operations.length >= 100000) fail("more than 100000 operations");
    operations.push(operation);
  };
  while (tasks.length) {
    const task = tasks.pop()!;
    // Compare containers only when replacing arrays/deep subtrees; ordinary object
    // differences walk each key once rather than rescanning the whole subtree.
    if (record(task.before) && record(task.after) && task.path.length < 100) {
      const keys = [
        ...new Set([...Object.keys(task.before), ...Object.keys(task.after)]),
      ]
        .sort()
        .reverse();
      for (const key of keys) {
        const path = [...task.path, key];
        if (!own(task.after, key)) append({ op: "delete", path });
        else if (!own(task.before, key))
          append({ op: "set", path, value: task.after[key] });
        else
          tasks.push({
            before: task.before[key],
            after: task.after[key],
            path,
          });
      }
    } else if (!equalJson(task.before, task.after)) {
      if (!task.path.length && !record(task.after))
        fail("root replacement must be an object");
      append({ op: "set", path: task.path, value: task.after });
    }
  }
  return operations;
}

export function applyStateDelta(before: unknown, ops: unknown): unknown {
  if (!Array.isArray(ops) || ops.length > 100000)
    fail("operations must be an array of at most 100000 items");
  const operations = copyJson(ops) as unknown[];
  for (const candidate of operations) {
    if (
      !record(candidate) ||
      !["set", "delete"].includes(candidate.op as string) ||
      !Array.isArray(candidate.path)
    )
      fail("invalid operation");
    const fields = Object.keys(candidate).sort().join(",");
    if (fields !== (candidate.op === "set" ? "op,path,value" : "op,path"))
      fail("unexpected or missing operation fields");
    if (
      candidate.path.length > 100 ||
      candidate.path.some((part) =>
        typeof part === "string"
          ? forbidden.has(part)
          : typeof part !== "number" || !Number.isSafeInteger(part) || part < 0,
      )
    )
      fail("invalid path");
    if (
      !candidate.path.length &&
      (candidate.op !== "set" || !record(candidate.value))
    )
      fail("root replacement must be an object");
  }
  let result = copyJson(before);
  const child = (
    parent: unknown,
    part: string | number,
    mustExist: boolean,
  ) => {
    if (Array.isArray(parent)) {
      if (typeof part !== "number" || part >= parent.length)
        fail("array index must exist");
    } else if (!record(parent) || typeof part !== "string")
      fail("path container/type mismatch");
    if (mustExist && !own(parent as object, part)) fail("path does not exist");
    return (parent as Record<string | number, unknown>)[part];
  };
  for (const op of operations as StateDeltaOperation[]) {
    if (!op.path.length) {
      result = op.op === "set" ? op.value : result;
      continue;
    }
    let parent = result;
    for (const part of op.path.slice(0, -1)) parent = child(parent, part, true);
    const last = op.path[op.path.length - 1];
    child(parent, last, op.op === "delete");
    if (op.op === "delete") {
      if (Array.isArray(parent)) fail("cannot delete an array index");
      delete (parent as Record<string | number, unknown>)[last];
    } else (parent as Record<string | number, unknown>)[last] = op.value;
  }
  return result;
}
