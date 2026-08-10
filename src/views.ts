export interface ComponentHtmlOptions {
  readonly parentOrigin: string;
  readonly theme?: string;
  readonly language?: string;
}

function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function componentTheme(theme: string | undefined): "DEFAULT" | "DARK" {
  return theme === "DARK" ? "DARK" : "DEFAULT";
}

export function componentHtml(options: ComponentHtmlOptions): string {
  const parentOrigin = escapeAttribute(options.parentOrigin);
  const theme = escapeAttribute(componentTheme(options.theme));
  const language = escapeAttribute(options.language?.trim() || "EN");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Timesheet &amp; Expense PDF Export</title>
  <link rel="stylesheet" href="/static/app.css">
</head>
<body data-parent-origin="${parentOrigin}" data-theme="${theme}" data-language="${language}">
  <main id="app"></main>
  <script src="/static/app.js"></script>
</body>
</html>`;
}
