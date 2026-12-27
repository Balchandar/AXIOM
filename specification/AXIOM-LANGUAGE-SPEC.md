# AXIOM language specification, version 0.1

This document defines modules, declarations, the element vocabulary, versioning and errors. It is completed by the [grammar](AXIOM-GRAMMAR.ebnf), the [type system](AXIOM-TYPE-SYSTEM.md) and the [execution semantics](AXIOM-SEMANTICS.md). The [conformance corpus](../conformance/README.md) is the executable form; where prose and corpus disagree, that is a defect to report.

## 1. Source text

- A module is a UTF-8 file with the extension `.axm`.
- Whitespace and `//` comments separate tokens and carry no meaning. Commas between items are optional.
- Names use ASCII letters, digits and `_`, and start with a letter. They are case-sensitive.
- Reserved words: `if then else match for in true false none with`. Other keywords are recognised by position, so `title` or `state` may be a field name.
- Strings are double-quoted, on one line, and interpolate `{expression}`. Escapes: `\n \t \" \\ \{ \}`.
- Nesting deeper than 100 levels is an error.

## 2. Modules

```
import { User, UserTable } from "./users.axm"
```

- A path is relative, ends in `.axm`, and may not leave the entry module's directory.
- **Declaration names are unique across the whole application**, not per module. A name is visible in the module that declares it and in modules that import it. Uniqueness is what lets `component.UserTable` be an address independent of files.
- Import cycles are allowed: declarations have no initialisation order.
- Names of all declarations except functions start with a capital letter.
- The prelude (`standard-library/prelude.axm`) is visible everywhere.

## 3. Declarations

### application

Exactly one per program.

| Property | Required | Value |
|---|---|---|
| `id` | yes | dotted lowercase identifier |
| `version` | yes | `"major.minor.patch"` of the application |
| `axiom` | yes | language version, `"0.1"` |
| `target` | yes | `browser` |
| `title` | yes | shown before the first page renders |
| `locale` | yes | language tag for the document |
| `network` | no | list of `"self"` and origins the application may contact |

### design

At most one per program. Tokens are the only source of colours and fonts.

| Category | Value | Used by |
|---|---|---|
| `color` | `#RGB` or `#RRGGBB` | color properties |
| `space`, `size`, `radius` | dimension | length properties |
| `font` | comma-separated family names in a string | `font` |
| `breakpoint` | dimension | `style below name { … }` |

### record, enum, function, state

```
record User { id: Number, name: Text, manager: Optional<Text> }
enum Filter { Everyone, Only(role: Role) }
function label(f: Filter): Text = match f { Everyone => "All", Only(role) => roleName(role) }
state Directory {
  users: List<User> = []
  derive count: Number = Directory.users.length
}
```

- Construct a record with `User(id: 1, …)`, naming every field. Copy with changes using `user with (name: "x")`.
- Construct a variant with `Filter.Only(role)`. In patterns the enum name is omitted. `variant` is not allowed as a payload field name.
- State is always read by its qualified name, `Directory.users`.

### resource

```
resource CreateUser(invitation: Invitation): User {
  post "/api/users"
  body: invitation
  on success(user) -> UserCreated(user)
  on failure(error) -> CreateFailed(error)
}
```

- `get` or `post`. Only `post` has a body.
- The URL starts with `/` or an `https://host/` origin, written literally. `http` is accepted for `localhost` and `127.0.0.1`. The origin must be granted by `network`.
- Interpolated parts are percent-encoded as one component. A part equal to `.` or `..` makes the request fail with `Network` without being sent.
- The resource's name is an expression of type `Remote<T>`: its current status.

### transition

```
transition SelectUser(user: User) {
  require !Directory.locked
  set Directory.selected = some(user)
  if user.isNew { request LoadProfile(user.id) }
  navigate Profile(user.id)
}
```

`SelectUser(user)` as an expression is an *event*: data naming the transition and its arguments. Evaluating it changes nothing; dispatching it runs the body.

### component

```
component Card(title: Text, note: Optional<Text>, onOpen: Event) {
  column { heading(text: title, level: 2) slot button(label: "Open") { on click -> onOpen } }
}
```

- The parameter list is the contract. Arguments are named. Only `Optional` parameters may be omitted, meaning `none`.
- Behaviour is passed in as `Event` parameters.
- `slot` marks where the caller's content goes. Passing content to a component without a slot is an error.
- Components have no state of their own.

### page

```
page Profile at "/users/{id}" {
  title: "User {id}"
  on enter -> LoadUser(id)
  …
}
```

- A `{parameter}` fills a whole path segment and has type `Text`.
- `Profile("42")` is an expression of type `Route`, used by `link` and `navigate`. There are no route strings, so a link cannot be broken.
- One page must be at `"/"`. When several routes match, a literal segment wins over a parameter, compared from the left. Two routes of the same shape are an error.

## 4. Views

`name @alias (arguments) { content }`. An alias gives a node an address that survives moves; it is unique within its declaration.

`if`/`else`, `for item in list key item.id`, and `match` select content. Conditions apply to content only: `style` and `on` cannot be conditional, but `style when condition { … }` can.

### Elements

| Element | Arguments (optional in *italics*) | Events | Content |
|---|---|---|---|
| `column` `row` `grid` | | | any |
| `region` | `role`: `navigation` `main` `header` `footer` `aside` `section`; *`label`*, required for `navigation`, `aside`, `section` | | any |
| `heading` | `text`, `level` 1 to 6 | | |
| `text` | `value` | | |
| `notice` | `text`, `tone`: `status` `alert` | | |
| `image` | `source`: path under `assets/`; `alt` | | |
| `list` | *`label`* | | `item` |
| `item` | | | any |
| `table` | `caption` | | `tableRow` |
| `tableRow` | | | `tableCell` `tableHeading` |
| `tableCell` | | | any |
| `tableHeading` | `text` | | |
| `button` | `label`, *`disabled`*, *`submit`* | `click` | |
| `link` | `label`, `to`: Route | | |
| `externalLink` | `label`, `href`: literal https URL | | |
| `form` | `label` | `submit` | any |
| `field` | `label`, `value`, *`kind`*: `text` `email` `password` `search` `tel` `url` `multiline`; *`error`*: Optional<Text>; *`disabled`* | `input(Text)` | |
| `checkbox` | `label`, `checked`, *`disabled`* | `change(Boolean)` | |
| `select` | `label`, `value`: T, `options`: List<T>, `text`: T => Text; *`disabled`* | `change(T)` | |

Every event an element lists must be handled, except `click` on `button(submit: true)`. No other element is interactive.

### Styles

`style { … }`, `style hover { … }`, `style below breakpoint { … }`, `style when condition { … }`. At most one unconditional block. `hover` and `below` outrank it, and `when` outranks all three. If two `when` blocks that both apply set the same property, which one wins is unspecified in 0.1.

| Properties | Value |
|---|---|
| `width` `minWidth` `maxWidth` `height` `minHeight` `maxHeight` `padding` `paddingX` `paddingY` `gap` `radius` `fontSize` `columnMinWidth` | length: a token, a dimension, `length * number`, `length + length` |
| `background` `color` `border` | color token |
| `font` | font token |
| `grow` `columns` | number literal |
| `align` | `"start"` `"center"` `"end"` `"stretch"` `"baseline"` |
| `justify` | `"start"` `"center"` `"end"` `"stretch"` `"between"` |
| `direction` | `"row"` `"column"` |
| `wrap` | `"wrap"` `"nowrap"` |
| `overflow` | `"auto"` `"hidden"` `"visible"` |
| `fontWeight` | `"normal"` `"medium"` `"semibold"` `"bold"` |
| `textAlign` | `"start"` `"center"` `"end"` |

## 5. Versioning

- **Language version** (`axiom: "0.1"`): a compiler accepts exactly the version it implements. Before 1.0 any version may break any program. From 1.0, a minor version may only add, and a program valid in 1.x stays valid with the same behaviour in 1.y for y > x.
- **Compiler version**: any change to generated output changes it, because it is part of the build identity.
- **Application version**: chosen by the author; it has no effect on compilation other than changing the build identity.
- **Graph addresses** are part of the language's public surface and follow the language version.

## 6. Errors

A diagnostic has a stable code, a severity, a message, a file, start and end positions (1-based line and column, 0-based offset) and, where they apply, `expected`, `actual` and `suggestion`. Errors prevent output; there is no fallback or partial build. After a syntax error, parsing resumes at the next declaration that starts a line.

| Code | Meaning |
|---|---|
| AXM1001 | unexpected character |
| AXM1002 | malformed or out-of-range number |
| AXM1003 | malformed color |
| AXM1004 | unterminated string |
| AXM1005 | unknown escape |
| AXM1010 | unexpected token |
| AXM1011 | nesting too deep |
| AXM1012 | not a declaration |
| AXM1013 | chained comparison |
| AXM2001 | unknown name |
| AXM2002 | name not imported |
| AXM2003 | name of the wrong kind |
| AXM2004 | duplicate or shadowing name |
| AXM2005 | built-in or reserved name |
| AXM2006, AXM2007, AXM2008 | unknown, missing, invalid application property |
| AXM2009 | declaration name not capitalised |
| AXM2010 | invalid route |
| AXM2011 | no `application` |
| AXM2012 | two pages with one route |
| AXM2013 | no page at `/` |
| AXM2020, AXM2021, AXM2022 | invalid module path, missing module, name not declared there |
| AXM3000 | type mismatch |
| AXM3001 | wrong number of type arguments |
| AXM3002 | nested Optional |
| AXM3003 | not a data type |
| AXM3004 | empty enum |
| AXM3005 | body on a GET request |
| AXM3006 | request origin not literal |
| AXM3007 | network access not granted |
| AXM3010 | cell set twice on one path |
| AXM3011 | derived cell set |
| AXM3012 | value cannot be interpolated |
| AXM3013 | design value outside a style |
| AXM3014 | misplaced or missing lambda |
| AXM3015 | `with` on something other than a record |
| AXM3016 | state read in a pure context |
| AXM3017 | unknown property or operation |
| AXM3018 | value is not callable |
| AXM3019 | incomparable values |
| AXM3020 | missing, unknown, repeated or surplus argument |
| AXM3030 | value cannot be matched |
| AXM3031, AXM3032, AXM3033, AXM3034 | unknown case, unreachable case, wrong arity, not exhaustive |
| AXM3040 | cyclic definition |
| AXM4001, AXM4002, AXM4003 | unknown token category, invalid token value, unknown token |
| AXM4010 | misplaced `style` or `on` |
| AXM4011 | `slot` outside a component |
| AXM4012 | element not allowed here |
| AXM4020 | region needs a label |
| AXM4021, AXM4022 | unknown or repeated event, unhandled event |
| AXM4023 | invalid literal argument |
| AXM4024 | missing asset |
| AXM4030, AXM4031, AXM4032 | second base style, unknown style property, invalid style value |
| AXM5001 | *warning*: text contrast below 4.5:1 |
| AXM6001 | *warning*: unused declaration, omitted from output |

Codes in the 7000s are rejections of an edit request, defined in the [authoring protocol](../architecture/AI-AUTHORING-PROTOCOL.md).

AXM5001 is raised where text and background colours are both known statically within one declaration. It is not a proof of sufficient contrast elsewhere.
