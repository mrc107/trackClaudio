// The tracker's tables, defined ONCE. Today they are tabs of the Google Sheet; in the Mac app they become SQLite tables.
// The block between the BEGIN/END lines is plain JSON on purpose: any language reads it (tests/schema.test.js checks it).
// Add a column at the END of a list only: the Sheet code appends missing columns and never reorders.
var SCHEMA = /* SCHEMA-JSON-BEGIN */ {
  "Links": ["id", "status", "url", "host", "kind", "title", "context", "catno", "genres", "personal", "priority",
    "image", "deejay_url", "mp3s", "deejay_mp3s", "thread_ids", "msg_id", "received", "subject", "resolved_at",
    "decided_at", "draft_id", "notes", "shop", "web_order", "zg_removed"],
  "Releases": ["key", "status", "artist", "title", "format", "label", "catno", "genres", "price", "release_date",
    "expected_arrival", "edition", "highlight", "priority", "bandcamp", "soundcloud", "youtube", "clone", "other_links",
    "discogs", "short_key", "promo_date", "promo_link", "order_date", "order_link", "arrived_date", "price_charged", "notes"],
  "_processed": ["message_id", "type", "processed_at"],
  "_jobs": ["id", "kind", "from", "to", "status", "created_at", "done_at", "notes"]
} /* SCHEMA-JSON-END */;

if (typeof module !== 'undefined') module.exports = SCHEMA;
