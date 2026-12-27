# AXIOM type system

Static, with declared types at every declaration boundary and inference inside expressions. There is no `any`, no cast and no implicit conversion.

## Types

```
T ::= Text | Number | Boolean                 scalars
    | List<T> | Optional<T>                   containers
    | R | E                                   records and enums, by name
    | Remote<T>                               status of a resource
    | Event | Route                           behaviour
```

`Number` is an IEEE 754 double; there is no separate integer type. Records and enums are nominal and may refer to themselves.

**Data types** are scalars, records, enums, and `List` or `Optional` of data types. Only data types may be stored in state, sent, received or compared. `Remote`, `Event` and `Route` may be passed to functions and components.

`Optional<Optional<T>>` is not a type (AXM3002). An absent value and a present absent value would be indistinguishable in JSON.

User-defined generics do not exist in 0.1. The built-in containers are the only parametric types.

## Assignability

`A ≤ B`, read "an A can be used where B is expected":

```
A ≤ A          Never ≤ B          A ≤ B  ⟹  C<A> ≤ C<B>   for C in List, Optional, Remote
```

`Never` is internal: `[]` has type `List<Never>` and `none` has type `Optional<Never>`. Covariance is sound because values are immutable. `T` is not assignable to `Optional<T>`; write `some(x)`.

`join(A, B)` is the smaller of two related types, applied inside containers. `if`, `match` and list literals have the join of their branches; no join is an error.

## Expressions

Γ maps locals to types. Σ holds declarations.

```
Γ ⊢ a : A   A ≤ Boolean   Γ ⊢ b : B   Γ ⊢ c : C         Σ(f) = (x₁: T₁ …) → R   Γ ⊢ eᵢ : Sᵢ   Sᵢ ≤ Tᵢ
──────────────────────────────────────────────         ─────────────────────────────────────────────
Γ ⊢ if a then b else c : join(B, C)                     Γ ⊢ f(e₁ …) : R

Γ ⊢ a : A   Γ ⊢ b : B   join(A, B) is data              Γ ⊢ r : Remote<T>
──────────────────────────────────────────              ──────────────────────────────────────────────────
Γ ⊢ a == b : Boolean                                    cases(r) = idle, loading, ready(T), failed(RequestError)
```

- `+ - * /` and `< <= > >=` take numbers. `&& || !` take booleans.
- Interpolation accepts `Text` and `Number` only.
- `match` accepts `Optional`, `Remote` and enums. Arms must be distinct, reachable and exhaustive, and a pattern binds every payload value or `_`.
- A local may not shadow another local.

### Operations

| On | Properties | Operations |
|---|---|---|
| `Text` | `length` `isEmpty` | `trim()` `lower()` `upper()` `contains(t)` `startsWith(t)` `toNumber(): Optional<Number>` |
| `Number` | | `round()` `mod(n)` `fixed(digits): Text` |
| `Optional<T>` | `isSome` | `or(T)` |
| `Remote<T>` | `isLoading` | `or(T)` |
| `List<T>` | `length` `isEmpty` `first: Optional<T>` | `where(f)` `any(f)` `all(f)` `find(f): Optional<T>` `map(f)` `sum(f)` `sortBy(f)` `append(T)` `concat(List<T>)` `take(n)` `reverse()` `contains(T)` |

`f` is a lambda, `x => expression`. Lambdas are not values: they exist only as arguments of these operations and of `select`'s `text`. This keeps the language first-order, which the termination argument relies on.

## Purity

| Context | May read |
|---|---|
| function body | its parameters |
| initial value of a cell | nothing |
| resource URL and body | its parameters |
| `for … key` | the item and enclosing locals |
| derived cell, transition, view, handler | state and locals |

## Program-level rules

Three relations must be acyclic (AXM3040): *calls* between functions, *reads* between derived cells, *renders* between components.

## Properties

**Termination.** Every expression, transition body and render terminates. Functions, derived cells and components form acyclic graphs; the only iteration is over finite lists; there are no first-class functions to encode recursion with. Sequences of *events* can be unbounded: a page's `on enter` may navigate, and a resource may be requested again when it completes. See the semantics for the bound on the first.

**Soundness.** A well-typed program does not apply an operation to a value of the wrong type. Values enter from literals, controls and the network; the last are rebuilt by a decoder generated from the declared type. This is argued by construction and exercised by tests. **It has not been formally proved.**

**Cost is not bounded.** Termination does not imply speed: nested `map` over large lists is polynomial in the data and exponential in the depth of function nesting.
