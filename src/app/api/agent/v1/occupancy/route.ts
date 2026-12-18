// Keep a tombstone for installed clients. No request can obtain a move
// authorization, start a scan, pair, or write a count after retirement.
export function POST() {
  return Response.json({ error: "Occupancy has been retired." }, {
    status: 410,
    headers: { "Cache-Control": "no-store" },
  });
}
