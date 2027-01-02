// The public catalog and each learner's phrase list project the same fields.
// For plain collections one analysis row suffices. No mechanism join or grouping.
export function catalogAnalysisSql(connectedSpeech: boolean) {
  return {
    columns: `analysis.kind AS analysis_kind,
      analysis.rank AS analysis_rank,
      analysis.pattern AS analysis_pattern,
      analysis.ipa AS analysis_ipa,
      analysis.search_query AS analysis_search_query,
      analysis.alternate_query AS analysis_alternate_query,
      ${connectedSpeech ? `CASE WHEN count(mechanisms.mechanism) > 0
        THEN json_group_array(json_array(mechanisms.mechanism, mechanisms.display_order))
        ELSE '[]'
      END` : "NULL"} AS mechanisms_json`,
    join: connectedSpeech ? "LEFT JOIN phrase_mechanisms AS mechanisms ON mechanisms.phrase_id = p.id" : "",
    group: connectedSpeech ? "GROUP BY p.id" : "",
  };
}
