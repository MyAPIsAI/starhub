/** Match page names and routes without filtering backend model search results. */
export function matchesProductPage(query: string, label: string, path: string) {
  return `${label} ${path}`
    .toLocaleLowerCase()
    .includes(query.trim().toLocaleLowerCase());
}

/** Resource pages share public URLs but must retain the workspace shell. */
export function productSearchState(path: string) {
  return /^\/(models|docs|status)(?:\/|\?|$)/.test(path)
    ? { inConsole: true }
    : undefined;
}
