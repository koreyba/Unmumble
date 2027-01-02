export function studyUnavailable() {
  return Response.json({ code: "STUDY_UNAVAILABLE", error: "Learning language unavailable." },
    { status: 503, headers: { "Cache-Control": "no-store" } });
}
