/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
*/

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import ts from "typescript";
import { repositoryRoot } from "../repository-paths.mjs";
import { validateLeanIdentifier } from "./lean-syntax.mjs";

async function readHierarchy(config) {
  const files = new Set(config.roots.flatMap(root => root.upstream?.declarations ?? []));
  const interfaces = new Map();
  const constructors = new Set();
  for (const file of files) {
    const source = ts.createSourceFile(file, await readFile(resolve(repositoryRoot, file), "utf8"),
      ts.ScriptTarget.Latest, true);
    for (const statement of source.statements) {
      if (ts.isInterfaceDeclaration(statement)) {
        const name = statement.name.text;
        const bases = interfaces.get(name) ?? new Set();
        for (const clause of statement.heritageClauses ?? []) {
          for (const base of clause.types) bases.add(base.expression.getText(source));
        }
        interfaces.set(name, bases);
      }
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          if (!declaration.type || !ts.isTypeLiteralNode(declaration.type)) continue;
          const prototype = declaration.type.members.find(member =>
            ts.isPropertySignature(member) && member.name.getText(source) === "prototype");
          if (prototype?.type && ts.isTypeReferenceNode(prototype.type)) {
            constructors.add(prototype.type.typeName.getText(source));
          }
        }
      }
    }
  }
  return { interfaces, constructors };
}

export async function planNominalViews(config) {
  const generation = config.generation;
  const { interfaces, constructors } = await readHierarchy(config);
  const { objects, standalone = [], parents = {} } = generation.views;
  const views = new Map();
  const active = new Set();
  const names = new Set();
  function add(id, isStandalone = false) {
    const existing = views.get(id);
    if (existing) return existing;
    if (active.has(id)) throw new Error(`cyclic nominal view inheritance at ${id}`);
    active.add(id);
    const mapping = generation.resources[id];
    const name = validateLeanIdentifier(typeof mapping === "object" ? mapping.lean : id, id);
    if (names.has(name)) throw new Error(`duplicate Lean view ${name}`);
    names.add(name);
    const bases = isStandalone ? [] : parents[id] ?? [...(interfaces.get(id) ?? [])];
    if (!isStandalone && !interfaces.has(id) && !Object.hasOwn(parents, id)) {
      throw new Error(`no TypeScript interface for nominal view ${id}`);
    }
    const classParents = bases.filter(base => constructors.has(base));
    if (classParents.length > 1) {
      throw new Error(`${id} has multiple TypeScript constructor parents: ${classParents.join(", ")}`);
    }
    const [primary] = classParents;
    const ordered = primary === undefined ? bases : [primary, ...bases.filter(base => base !== primary)];
    const direct = ordered.map(base => add(base));
    const inherited = new Set(direct.flatMap(base => [base, ...base.ancestors]));
    const view = {
      name, standalone: isStandalone, direct, ancestors: inherited,
      upcast: !isStandalone && (primary !== undefined || Object.hasOwn(parents, id) ||
        (bases.length === 0 && constructors.has(id))),
    };
    views.set(id, view);
    active.delete(id);
    return view;
  }
  for (const id of standalone) add(id, true);
  for (const id of objects) add(id);
  return [...views.values()];
}

export function checkAncestorMethods(views, operations) {
  const methods = new Map();
  for (const { lean, receiver, arguments: args } of operations) {
    if (receiver.kind !== "argument" && args[0]?.type !== lean.namespace) continue;
    const names = methods.get(lean.namespace) ?? new Set();
    names.add(lean.name);
    methods.set(lean.namespace, names);
  }
  for (const view of views) {
    const owners = new Map();
    for (const item of [view, ...view.ancestors]) {
      for (const method of methods.get(item.name) ?? []) {
        const owner = owners.get(method);
        if (owner !== undefined) {
          throw new Error(`${view.name} inherits overlapping method ${method} from ${owner} and ${item.name}`);
        }
        owners.set(method, item.name);
      }
    }
  }
}

export function renderNominalViews(views) {
  return views.map(({ name, standalone, direct, upcast }) => {
    const bases = direct.length === 0 ? ["Lean.Vir.Js.ObjectRef"] : direct.map(view => view.name);
    const primary = bases[0];
    const projection = primary === "Lean.Vir.Js.ObjectRef" ? "toObjectRef" : `to${primary}`;
    const inheritance = standalone ? "" : ` extends ${bases.join(", ")}`;
    const field = standalone ? "\n  handle : Lean.Vir.JsHandle" : "";
    const create = standalone ? "handle" : `${primary}.unsafeFromHandle handle`;
    const coe = upcast
      ? `\n\n@[inline] instance : CoeOut ${name} ${primary} where\n  coe := ${name}.${projection}`
      : "";
    return `/-- Exact native \`${name}\` view. -/
@[vir_js_interface "${name}"]
structure ${name}${inheritance} where
  private mk ::${field}

@[inline] def ${name}.unsafeFromHandle (handle : Lean.Vir.JsHandle) : ${name} :=
  ⟨${create}⟩

@[inline] instance : Lean.Vir.JsHandleView ${name} where
  toHandle value := value.handle
  unsafeFromHandle := ${name}.unsafeFromHandle${coe}`;
  }).join("\n\n");
}
