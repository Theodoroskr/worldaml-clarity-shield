# Add BHub Network International to the News page

## What changes
- The News page will also pull stories from BHub Network's international feed (https://bhubnetwork.com/rss/international.xml). The feed is live and works.
- Its stories go under a new "International Business" tab, labelled "BHub Network" as the source. This feed covers general business news, not only compliance, so a separate tab keeps it out of the AML and sanctions tabs.
- Stories show up after the next scheduled news refresh, or straight away after a manual refresh.

## Technical details
- `supabase/functions/refresh-news/index.ts`: add `{ url: "https://bhubnetwork.com/rss/international.xml", source: "BHub Network", category: "International Business" }` to `FEEDS`.
- News page: add "International Business" to the category tabs.
- Deploy refresh-news, run it once, and confirm BHub stories appear on /news.
