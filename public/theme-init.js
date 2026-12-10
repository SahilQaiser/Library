// Applies the saved (or system) colour theme before first paint. Kept as a separate file so the page
// can use a strict Content-Security-Policy with no inline scripts.
try {
  var t = localStorage.getItem("theme");
  if (t === "dark" || (!t && matchMedia("(prefers-color-scheme: dark)").matches)) document.documentElement.classList.add("dark");
} catch (e) {}
