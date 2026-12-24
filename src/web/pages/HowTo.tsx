import { Link, Navigate, useParams } from "react-router-dom";
import { HOWTOS } from "../lib/howto";
import SnapQuoteDemo from "../components/SnapQuoteDemo";
import TextQuoteDemo from "../components/TextQuoteDemo";
import YearPictureDemo from "../components/YearPictureDemo";
import GuestShareDemo from "../components/GuestShareDemo";
import OfflineGuide from "../components/OfflineGuide";

const GUIDES: Record<string, () => React.ReactElement> = { "snap-quote": SnapQuoteDemo, "text-quote": TextQuoteDemo, "year-picture": YearPictureDemo, "guest-share": GuestShareDemo, "read-offline": OfflineGuide };

/** The how-to guides: a list, and one page per guide. */
export default function HowTo() {
  const { id } = useParams();
  if (!id) {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">How-to guides</h1>
        <div className="card divide-y divide-line overflow-hidden">
          {HOWTOS.map((h) => (
            <Link key={h.id} to={`/help/${h.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-sunken">
              <span><span className="block font-medium">{h.title}</span><span className="block text-xs text-muted">{h.blurb}</span></span>
              <span aria-hidden className="text-muted">›</span>
            </Link>
          ))}
        </div>
      </div>
    );
  }
  const guide = HOWTOS.find((h) => h.id === id), Demo = GUIDES[id];
  if (!guide || !Demo) return <Navigate to="/help" replace />;
  return (
    <div className="mx-auto max-w-xl space-y-4">
      <p className="text-sm"><Link to="/help" className="text-link underline">← How-to guides</Link></p>
      <h1 className="font-serif text-2xl font-bold sm:text-xl sm:font-semibold">{guide.title}</h1>
      <p className="text-sm text-muted">{guide.blurb}</p>
      <Demo />
    </div>
  );
}
