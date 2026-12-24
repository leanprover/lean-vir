/*
Copyright (c) 2026 Lean FRO LLC. All rights reserved.
Released under Apache 2.0 license as described in the file LICENSE.
Author: Emilio J. Gallego Arias
*/

// A TypeScript union is one JavaScript value with no tag, so its Lean view is
// opaque. Each arm coerces into the view and keeps the exact value, and `as?`
// narrows it back. An arm is written as in TypeScript: `string`, `boolean`,
// `number`, an interface name, or a quoted literal such as `'until-found'`.

import ts from "typescript";
import { validateLeanIdentifier } from "./lean-syntax.mjs";

const primitives = new Map([
  [ts.SyntaxKind.StringKeyword, "string"],
  [ts.SyntaxKind.BooleanKeyword, "boolean"],
  [ts.SyntaxKind.NumberKeyword, "number"],
]);
const primitiveNames = new Set(primitives.values());

// Arms are a set: order and repetition do not change a TypeScript union.
function sameArms(left, right) {
  const arms = new Set(left);
  const others = new Set(right);
  return arms.size === others.size && [...arms].every((arm) => others.has(arm));
}

function literalValue(arm) {
  return /^'(.*)'$/su.exec(arm)?.[1];
}

// The configured union with exactly the arms of a TypeScript union shape.
export function unionForShape(unions, shape) {
  const arms = shape.options.map((option) => {
    if (option.kind === "primitive") return option.name;
    if (option.kind === "ref" && (option.args?.length ?? 0) === 0) return option.id;
    if (option.kind === "literal" && typeof option.value === "string") return `'${option.value}'`;
    return undefined;
  });
  if (arms.includes(undefined)) return undefined;
  return Object.keys(unions ?? {}).find((name) => sameArms(unions[name].arms, arms));
}

// `CanvasImageSource` names a type alias, `HTMLElement.hidden` a property, and
// `ParentNode.replaceChildren.nodes` a parameter of a method.
function declaredTypes(path, sources) {
  const [owner, member, parameter] = path.split(".");
  const types = [];
  for (const source of sources) {
    for (const statement of source.statements) {
      if (member === undefined) {
        if (ts.isTypeAliasDeclaration(statement) && statement.name.text === owner) types.push(statement.type);
        continue;
      }
      if (!ts.isInterfaceDeclaration(statement) || statement.name.text !== owner) continue;
      for (const item of statement.members) {
        if (item.name === undefined || item.name.getText(source) !== member) continue;
        if (parameter === undefined && ts.isPropertySignature(item)) types.push(item.type);
        if (parameter === undefined || !ts.isMethodSignature(item)) continue;
        for (const candidate of item.parameters) {
          if (candidate.name.getText(source) !== parameter) continue;
          const rest = candidate.dotDotDotToken !== undefined && ts.isArrayTypeNode(candidate.type);
          types.push(rest ? candidate.type.elementType : candidate.type);
        }
      }
    }
  }
  return types;
}

function armsOf(type, sources, aliases = []) {
  if (ts.isParenthesizedTypeNode(type)) return armsOf(type.type, sources, aliases);
  if (ts.isUnionTypeNode(type)) return type.types.flatMap((arm) => armsOf(arm, sources, aliases));
  if (primitives.has(type.kind)) return [primitives.get(type.kind)];
  if (ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal)) return [`'${type.literal.text}'`];
  if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) && type.typeArguments === undefined) {
    const name = type.typeName.text;
    if (aliases.includes(name)) throw new Error(`recursive union alias ${name}`);
    const [alias] = declaredTypes(name, sources);
    return alias === undefined ? [name] : armsOf(alias, sources, [...aliases, name]);
  }
  throw new Error(`unsupported union arm ${type.getText()}`);
}

// Each union must list exactly the arms TypeScript declares, so an upgrade of
// the declarations cannot silently widen or narrow it.
export function planUnions(generation, sources, views) {
  const { constructor } = generation.abiProfile?.resource ?? {};
  const unions = Object.entries(generation.views.unions ?? {});
  return unions.map(([name, { declaration, arms }], index) => {
    validateLeanIdentifier(name, `union ${name}`);
    if (new Set(arms).size !== arms.length) throw new Error(`union ${name} lists an arm twice`);
    // A member finds its view by its arms, so two views cannot share them.
    const twin = unions.slice(0, index).find(([, other]) => sameArms(other.arms, arms));
    if (twin !== undefined) throw new Error(`unions ${twin[0]} and ${name} have the same arms`);
    const types = declaredTypes(declaration, sources);
    if (types.length !== 1) {
      throw new Error(`union ${name} needs one TypeScript declaration ${declaration}, found ${types.length}`);
    }
    const declared = [...new Set(armsOf(types[0], sources))];
    if (declared.length < 2) throw new Error(`union ${name}: ${declaration} is not a union`);
    if (!sameArms(arms, declared)) {
      throw new Error(`union ${name} must list the arms of ${declaration}: ${declared.join(", ")}`);
    }
    return {
      name,
      typescript: arms.map((arm) => arm.replaceAll("'", "\"")).join(" | "),
      coercions: arms.filter((arm) => literalValue(arm) === undefined).map((arm) => {
        if (primitiveNames.has(arm)) {
          const type = generation.abiProfile?.types?.[arm];
          if (type === undefined) throw new Error(`union ${name} arm ${arm} has no type in generation.abiProfile`);
          return type.representation === "view" ? type.lean : `(${constructor} ${type.lean})`;
        }
        const view = views.get(arm);
        if (view === undefined) throw new Error(`union ${name} arm ${arm} has no Lean view`);
        return view.name;
      }),
      literals: arms.map(literalValue).filter((value) => value !== undefined).map((value) => ({
        value,
        lean: validateLeanIdentifier(
          value.replace(/[^A-Za-z0-9]+([A-Za-z0-9])/gu, (_, next) => next.toUpperCase()),
          `union ${name} literal ${value}`,
        ),
      })),
    };
  });
}

export function renderUnions(unions) {
  return unions.flatMap(({ name, coercions, literals }) => [
    ...coercions.map((arm) => `@[inline] instance : Coe ${arm} ${name} where
  coe := Lean.Vir.JsHandleView.unsafeCast`),
    ...literals.map(({ value, lean }) => `/-- The \`"${value}"\` value of \`${name}\`. -/
def ${name}.${lean} : Lean.Vir.RuntimeM ${name} := do
  return Lean.Vir.JsHandleView.unsafeCast (← Lean.Vir.JsValue.ofString ${JSON.stringify(value)})`),
    `/-- Checks which type a \`${name}\` holds, as \`typeof\` and \`instanceof\` do. -/
@[inline] def ${name}.as? (self : ${name}) (target : Type) [Lean.Vir.JsHandleView target]
    [Lean.Vir.Js.Cast m target] : m (Option target) :=
  Lean.Vir.Js.cast? (Lean.Vir.Js.erase self)`,
  ]);
}
