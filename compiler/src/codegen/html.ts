import type { IrUnit } from "../ir.ts";

const escape = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/**
 * The document shell. The policy is derived from declared capabilities, so the browser enforces
 * the same network access the compiler checked.
 */
export function documentHtml(app: Extract<IrUnit, { kind: "application" }>): string {
  const connect = app.network.map((n) => (n === "self" ? "'self'" : n)).join(" ") || "'none'";
  const policy = [
    "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self'", `connect-src ${connect}`,
    "base-uri 'none'", "form-action 'none'", "require-trusted-types-for 'script'", "trusted-types 'none'",
  ].join("; ");
  return `<!DOCTYPE html>
<html lang="${escape(app.locale)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${escape(policy)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="application-name" content="${escape(app.title)}">
<title>${escape(app.title)}</title>
<link rel="stylesheet" href="/app.css">
<script type="module" src="/app.js"></script>
</head>
<body>
<div id="app"></div>
<noscript>${escape(app.title)} requires JavaScript.</noscript>
</body>
</html>
`;
}
