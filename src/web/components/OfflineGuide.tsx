const STEPS: [string, string][] = [
  ["Save the book while you are online", "Open the book’s page and tap “⤓ Save for offline”. It shows the file size, and a progress bar while it saves."],
  ["Check it saved", "The button changes to “✓ Saved for offline”. Do this on each device you want to read on: a saved book stays on that device only."],
  ["Open it with no network", "Open the app as usual. Without a connection you land on “Saved for offline”. If you are already inside, tap “Read your saved books” in the banner that appears."],
  ["Read as normal", "Your place is kept on the device and sent to the library when you are back online."],
  ["Free up space", "Tap Remove next to a book, on its page or on the Saved for offline list. That page also shows how much space the library is using on your device."],
];

/** A short written guide to reading without a network. */
export default function OfflineGuide() {
  return (
    <div className="space-y-4">
      <ol className="space-y-3">
        {STEPS.map(([title, text], i) => (
          <li key={title} className="card flex gap-3 p-4">
            <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-white">{i + 1}</span>
            <span><b className="block">{title}</b><span className="text-sm text-muted">{text}</span></span>
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted">Your browser decides how much it keeps, and it may clear saved books if the device runs low on space. Save a book again if it has gone.</p>
    </div>
  );
}
