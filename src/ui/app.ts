export {};

const current = new URL(window.location.href);
if (current.searchParams.has("auth_token")) {
  current.searchParams.delete("auth_token");
  window.history.replaceState(null, "", `${current.pathname}${current.search}${current.hash}`);
}
