/** Open the quick search (books, lists, highlights, journal, pages), optionally with text already typed in. */
export const OPEN_SEARCH_ALL = "open-search-all";
export const openSearchAll = (text = "") => window.dispatchEvent(new CustomEvent<string>(OPEN_SEARCH_ALL, { detail: text }));
