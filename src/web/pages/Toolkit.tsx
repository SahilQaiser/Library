import { Link } from "react-router-dom";

const TOOLS = [
  { to: "/admin/toolkit/pdf", title: "Make a PDF with AI", blurb: "Give it a text file, a PDF or a picture of pages, choose a theme, and Gemini lays it out as a finished book you can save as a PDF." },
];

/** Admin toolkit: tools for fixing and creating books. More will be added here. */
export default function Toolkit() {
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">Toolkit</h1>
      <p className="text-sm text-muted">Tools for fixing and creating books. AI tools share a daily limit that an admin can change in Settings.</p>
      <ul className="grid gap-3 sm:grid-cols-2">
        {TOOLS.map((t) => (
          <li key={t.to}>
            <Link to={t.to} className="card block h-full p-4 transition hover:bg-sunken">
              <h2 className="font-serif text-lg font-bold">{t.title}</h2>
              <p className="mt-1 text-sm text-muted">{t.blurb}</p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
