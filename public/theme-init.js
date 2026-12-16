// Applies the saved (or system) colour theme before first paint. Kept as a separate file so the page
// can use a strict Content-Security-Policy with no inline scripts.
try {
  var t = localStorage.getItem("theme");
  var root = document.documentElement.classList;
  if (t === "dark" || (!t && matchMedia("(prefers-color-scheme: dark)").matches)) root.add("dark");
  else if (t === "read") root.add("read");
} catch (e) {}
