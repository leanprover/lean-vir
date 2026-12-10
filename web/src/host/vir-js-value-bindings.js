/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

// Shared by the passive providers. Each binding evaluates the member on the
// actual receiver, so native accessors and exceptions keep their behavior.
export function propertyGetters(prefix, members) {
  return Object.fromEntries(Object.entries(members).map(([target, property]) =>
    [`${prefix}.${target}`, receiver => receiver[property]]));
}

export function propertySetters(prefix, members) {
  return Object.fromEntries(Object.entries(members).map(([target, property]) =>
    [`${prefix}.${target}`, (receiver, value) => { receiver[property] = value; }]));
}

// Each wrapper always passes exactly the declared arguments, including any
// omitted values as undefined. Forward even the return from a native void method.
const forwardMethod = {
  0: method => receiver => receiver[method](),
  1: method => (receiver, a) => receiver[method](a),
  2: method => (receiver, a, b) => receiver[method](a, b),
  3: method => (receiver, a, b, c) => receiver[method](a, b, c),
  4: method => (receiver, a, b, c, d) => receiver[method](a, b, c, d),
  5: method => (receiver, a, b, c, d, e) => receiver[method](a, b, c, d, e),
  6: method => (receiver, a, b, c, d, e, f) => receiver[method](a, b, c, d, e, f),
  7: method => (receiver, a, b, c, d, e, f, g) => receiver[method](a, b, c, d, e, f, g),
  8: method => (receiver, a, b, c, d, e, f, g, h) => receiver[method](a, b, c, d, e, f, g, h),
  9: method => (receiver, a, b, c, d, e, f, g, h, i) => receiver[method](a, b, c, d, e, f, g, h, i),
};

export function methodBindings(prefix, members) {
  // Use [arity, method] when the binding target has a different name.
  return Object.fromEntries(Object.entries(members).map(([target, spec]) => {
    const [arity, method] = Array.isArray(spec) ? spec : [spec, target];
    return [`${prefix}.${target}`, forwardMethod[arity](method)];
  }));
}

export function identityBindings(prefix, names) {
  return Object.fromEntries(names.map(name => [`${prefix}.${name}`, value => value]));
}

export function createJsValueHostBindings() {
  const bindings = {};
  for (const [target, codec] of Object.entries(jsValueCodecs)) {
    bindings[target] = (value) => codec.toJs(value);
    bindings[`${target}.value`] = (value) => codec.fromJs(value);
  }
  bindings["js.string.owned"] = jsStringValue;
  Object.assign(bindings,
    propertyGetters("js.string", { length: "length" }),
    methodBindings("js.string", {
      concat: 1, slice: 2, includes: 1, startsWith: 1, endsWith: 1,
      trim: 0, toLowerCase: 0, toUpperCase: 0,
    }),
    methodBindings("js.number", { toString: 1 }),
    methodBindings("js.nat", { toString: 1 }));
  bindings["js.string.equal"] = (left, right) => left === right;
  bindings["js.string.interpolate"] = (prefix, value) => `${prefix}${value}`;
  bindings["js.nat.add"] = (left, right) => left + right;
  bindings["js.nat.mul"] = (left, right) => left * right;
  bindings["js.nat.equal"] = (left, right) => left === right;
  bindings["js.nat.lt"] = (left, right) => left < right;
  bindings["js.nat.le"] = (left, right) => left <= right;
  bindings["js.number.add"] = (left, right) => left + right;
  bindings["js.number.sub"] = (left, right) => left - right;
  bindings["js.number.mul"] = (left, right) => left * right;
  bindings["js.number.div"] = (left, right) => left / right;
  bindings["js.number.rem"] = (left, right) => left % right;
  bindings["js.number.neg"] = (value) => -value;
  bindings["js.number.equal"] = (left, right) => left === right;
  bindings["js.number.lt"] = (left, right) => left < right;
  bindings["js.number.le"] = (left, right) => left <= right;
  bindings["js.number.isNaN"] = (value) => Number.isNaN(value);
  bindings["js.number.isFinite"] = (value) => Number.isFinite(value);
  bindings["js.number.isInteger"] = (value) => Number.isInteger(value);
  bindings["js.boolean.not"] = (value) => !value;
  bindings["js.boolean.equal"] = (left, right) => left === right;
  bindings["js.string.isString"] = (value) => typeof value === "string";
  bindings["js.number.isNumber"] = (value) => typeof value === "number";
  bindings["js.boolean.isBoolean"] = (value) => typeof value === "boolean";
  bindings["js.number.fromAny"] = (value) => {
    if (typeof value !== "number") throw new TypeError("js.number.fromAny expects a primitive JavaScript number");
    return value;
  };
  bindings["js.boolean.fromAny"] = (value) => {
    if (typeof value !== "boolean") throw new TypeError("js.boolean.fromAny expects a primitive JavaScript boolean");
    return value;
  };
  bindings["js.string.fromAny"] = (value) => {
    if (typeof value !== "string") {
      throw new TypeError("js.string.fromAny expects a primitive JavaScript string");
    }
    return value;
  };
  bindings["js.undefined"] = () => undefined;
  bindings["js.undefinedOr.isUndefined"] = (value) => value === undefined;
  bindings["js.undefinedOr.value"] = (value) => {
    if (value === undefined) {
      throw new TypeError("js.undefinedOr.value expects a defined value");
    }
    return value;
  };
  bindings["js.nullable.null"] = () => null;
  return bindings;
}

const jsValueCodecs = {
  "js.string": {
    toJs: jsStringValue,
    fromJs: jsStringPayload,
  },
  "js.nat": {
    toJs: jsNatValue,
    fromJs: jsNatPayload,
  },
  "js.bool": {
    toJs: jsBoolValue,
    fromJs: jsBoolPayload,
  },
  "js.float": {
    toJs: jsFloatValue,
    fromJs: jsFloatPayload,
  },
};

function jsStringValue(value) {
  if (typeof value !== "string") {
    throw new Error("js.string expects a string");
  }
  return value;
}

function jsStringPayload(value) {
  if (typeof value !== "string") {
    throw new Error("js.string.value expects a JS string");
  }
  return value;
}

function jsNatValue(value) {
  if (
    typeof value !== "string" &&
    typeof value !== "number" &&
    typeof value !== "bigint"
  ) {
    throw new Error("js.nat expects a natural number");
  }
  const text = String(value);
  if (!/^(0|[1-9][0-9]*)$/.test(text)) {
    throw new Error("js.nat expects a natural number");
  }
  return BigInt(text);
}

function jsNatPayload(value) {
  if (typeof value !== "bigint" || value < 0n) {
    throw new Error("js.nat.value expects a JS natural number");
  }
  return value;
}

function jsBoolValue(value) {
  if (typeof value !== "boolean") {
    throw new Error("js.bool expects a boolean");
  }
  return value;
}

function jsBoolPayload(value) {
  if (typeof value !== "boolean") {
    throw new Error("js.bool.value expects a JS boolean");
  }
  return value;
}

function jsFloatValue(value) {
  if (typeof value !== "number") {
    throw new Error("js.float expects a number");
  }
  return value;
}

function jsFloatPayload(value) {
  if (typeof value !== "number") {
    throw new Error("js.float.value expects a JS number");
  }
  return value;
}
