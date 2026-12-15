# Ideas inspired by BookOrbit

Source: https://github.com/bookorbit/bookorbit (README, feature list, and a dashboard screenshot of the live demo).
BookOrbit is AGPL-3.0, so take ideas only, never copy its code.
Nothing here is built. The user picks which to build, then asks for commit/push/deploy separately.
Anything that adds a table needs a numbered migration (next is 0024) and "migrate" in the deploy request.

## Suggested first step (from the dashboard screenshot)
1. **Home dashboard**: a landing page with a few cards: reading streak (days in a row, best streak, last 7 days as dots), reading goal ring, "Continue reading", and later a "customise" button to choose and order cards. Combines open ideas 7 (Resume) and 8 (Streak) in next-steps.md.
2. **Highlight of the day**: one random highlight of the user's own, shown as a quote on the home page.
3. **Discover something new**: a random strip of books the user has not started.
4. **Reading DNA card**: a label plus sliders (length, variety, rhythm, time of day, speed) worked out from reading sessions, "based on N books".
5. **Monthly challenge**: one auto-chosen challenge a month, such as "finish your oldest unfinished book", with a progress bar.
6. **Smart collections in the sidebar**: saved filters (for example "Unread Sci-Fi") with live counts and a + button to add one.
7. **Counts next to sidebar entries** for authors, genres and series (check whether these already exist).

## Small library ideas
8. **Missing volumes in a series**: each series shows read, owned and the gaps.
9. **Reading journal**: a short per-book diary, separate from highlights and reviews.
10. **Command-K search** from anywhere: books, authors, lists, notes. Overlaps open idea 10 (book notes search).
11. **Custom fields** on a book (date, number, link, yes/no) that can be sorted and filtered.
12. **Second sort level and a sortable table view.**
13. **Genre and tag pages**: a page for every genre or tag.
14. **Achievements** (badges) and **Reading DNA** as an extension of stats and year in reading.
15. **Finish history**: a record of every finished read and reread, so a book can be read more than once.
16. **Editions merging**: one book in several formats or translations shows once (extends the duplicate finder).
17. **Highlight filters** by colour and style. Export (Markdown, CSV, JSON) was declined earlier; skip unless the user changes their mind.

## Medium effort
18. **Book requests**: users ask for a title, an admin fulfils it. Migration 0012 already covers requests, so check what exists first.
19. **OPDS feed** so third-party reader apps can browse the library (fits a Worker well).
20. **Metadata from Open Library or Google Books**: same as open idea 4.
21. **Read aloud**: same as open idea 6.
22. **Read-only API keys** for scripts.
23. **Readwise sync** (push highlights out); Hardcover and StoryGraph are bigger.
24. **Send to Kindle by email**: needs an email service, harder on Workers.
25. **Writing edited metadata or covers back into the EPUB or PDF**: heavy for a Worker.

## Probably too big or off-target
Audiobooks and read-along, comics panel mode, native iOS/Android/Watch apps, KOReader/Kobo sync, torrent and Usenet downloading, AI companion, OIDC/SSO, 25-language interface.
