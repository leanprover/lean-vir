/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

// A TypeScript interface that programs fill in with a literal, such as
// `RequestInit`, becomes a `js_object` type with the same property names. Each
// property either has a type VIR maps or a reviewed entry in `properties`, so a
// TypeScript upgrade cannot add or change one silently.

import ts from "typescript";
import { leanBinderIdentifier, validateLeanIdentifier } from "./lean-syntax.mjs";
import { planStringEnums } from "./unions.mjs";

const primitives = new Map([
  [ts.SyntaxKind.StringKeyword, "string"],
  [ts.SyntaxKind.BooleanKeyword, "boolean"],
  [ts.SyntaxKind.NumberKeyword, "number"],
]);

function leanType(type, generation) {
  const primitive = primitives.get(type?.kind);
  if (primitive !== undefined) return generation.abiProfile.types[primitive]?.lean;
  if (type === undefined || !ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName) ||
      type.typeArguments !== undefined) return undefined;
  const name = type.typeName.text;
  if (generation.views?.stringEnums?.includes(name)) return name;
  return generation.views?.objects?.includes(name) ? name : undefined;
}

export function planObjectTypes(generation, sources) {
  const { interfaces, properties: reviewed = {} } = generation.objects;
  if (new Set(interfaces).size !== interfaces.length) throw new Error("object types are listed twice");
  const used = new Set();
  const planned = new Set();
  const objects = interfaces.map((name) => {
    validateLeanIdentifier(name, `object type ${name}`);
    const declarations = sources.flatMap((source) => source.statements)
      .filter((statement) => ts.isInterfaceDeclaration(statement) && statement.name.text === name);
    if (declarations.length === 0) throw new Error(`object type ${name} has no TypeScript interface`);
    if (declarations.some((declaration) => declaration.typeParameters !== undefined)) {
      throw new Error(`object type ${name} has type parameters`);
    }
    const parents = [...new Set(declarations.flatMap((declaration) => declaration.heritageClauses ?? [])
      .flatMap((clause) => clause.types.map((type) => type.getText())))];
    if (parents.length > 1) throw new Error(`object type ${name} has several parents: ${parents.join(", ")}`);
    // Lean needs the parent first.
    if (parents.length === 1 && !planned.has(parents[0])) {
      throw new Error(`object type ${name} must come after its parent ${parents[0]}`);
    }
    planned.add(name);
    const properties = declarations.flatMap((declaration) => [...declaration.members]).flatMap((member) => {
      const key = `${name}.${member.name?.getText()}`;
      if (!ts.isPropertySignature(member) || !ts.isIdentifier(member.name)) {
        throw new Error(`object type ${name} has an unsupported member: ${member.getText()}`);
      }
      const choice = reviewed[key];
      if (choice !== undefined) {
        used.add(key);
        const actual = member.type?.getText();
        if (choice.typescript !== actual) {
          throw new Error(`${key} was reviewed as ${choice.typescript}, but TypeScript now has ${actual}`);
        }
      }
      if (choice?.omit) return [];
      const automatic = leanType(member.type, generation);
      if (choice !== undefined && choice.type === automatic) throw new Error(`${key} does not need a reviewed type`);
      const type = choice?.type ?? automatic;
      if (type === undefined) throw new Error(`${key} needs a reviewed type for ${member.type?.getText()}`);
      return [{ name: member.name.text, optional: member.questionToken !== undefined, type }];
    });
    return { name, parent: parents[0], properties };
  });
  const unused = Object.keys(reviewed).filter((key) => !used.has(key));
  if (unused.length > 0) throw new Error(`reviewed object properties do not exist: ${unused.join(", ")}`);
  const types = new Set(objects.flatMap(({ properties }) => properties.map(({ type }) => type)));
  const stringEnums = (generation.views?.stringEnums ?? []).filter((name) => types.has(name));
  return { objects, enums: planStringEnums({ views: { stringEnums } }, sources, new Map()) };
}

export function renderObjectTypes({ objects, enums }) {
  return [
    ...enums.map(({ name, literals }) => `/-- The JavaScript string for this value, which Lean converts once and keeps. -/
def «${name}».toJs : «${name}» → Lean.Vir.RuntimeM Lean.Vir.Js.String
${literals.map(({ value, lean }) => `  | .«${lean}» => pure (Lean.Vir.JsValue.Internal.literal ${JSON.stringify(value)})`).join("\n")}

/-- The choice for a JavaScript string, compared without converting it. Any other value is an error. -/
def «${name}».ofJs (value : Lean.Vir.Js.Any) : Lean.Vir.RuntimeM «${name}» := do
${literals.map(({ value, lean }) => `  if ← Lean.Vir.Js.strictEqual value (Lean.Vir.JsValue.Internal.literal ${JSON.stringify(value)}) then return .«${lean}»`).join("\n")}
  throw (.new "the value is not a ${name}")

@[inline] instance : Lean.Vir.Js.Property «${name}» Lean.Vir.Js.String := ⟨«${name}».toJs⟩
@[inline] instance : Lean.Vir.Js.Property.Read «${name}» «${name}» := ⟨«${name}».ofJs⟩`),
    ...objects.map(({ name, parent, properties }) =>
      `/-- TypeScript's \`${name}\`. Create one with \`js%{ ... }\`. -/
js_object ${name}${parent === undefined ? "" : ` extends ${parent}`} where
${properties.map((property) => `  ${leanBinderIdentifier(property.name, "object property")}${property.optional ? "?" : ""} : ${property.type}`).join("\n")}`),
  ].join("\n\n");
}
