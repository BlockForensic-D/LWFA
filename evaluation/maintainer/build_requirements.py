# MAINTAINER TOOL (run once): transcribes the kit v0.8.1 suite assertions into config/requirements.json. run_all.sh never calls it.
import json
R = []
def add(row, src, *checks, macro=None):
    R.append({"rowID": row, "checker": "T3", "source": src, **({"macro": macro} if macro else {}), "checks": [list(c) for c in checks]})
CC, EX = "suite/core-cases.js", "suite/extensions.js"
REQ = "disclosure.requiredRecords[*].record.recordID"
MAT = "packageAssessment.materialResults"
add("SR-00/normal", CC+":69-70,107-118", ("packageAssessment.materialResults", "lengthEq", 7), (MAT+"[*].status", "allEq", "HASH_MATCH"),
    (REQ, "includes", "challenge-runtime"), (REQ, "includes", "response-runtime"), (REQ, "includes", "review-observation"), macro="COMPLETE_CORE")
add("SR-01/positive-control", CC+":69-70,124", macro="COMPLETE_CORE")
add("SR-01/substituted-byte", CC+":130-135", (MAT+"[blobRef.ownerVersionRef.objectID=artifact-cron].status", "eq", "HASH_MISMATCH"), ("procedure.status", "eq", "NOT_RUN"), macro="COMPLETE_CORE")
add("SR-02/revised-basis-control", CC+":165-169", (MAT+"[*].status", "allEq", "HASH_MATCH"), macro="COMPLETE_CORE")
add("SR-03/wrong-version", CC+":181-184", ("packageAssessment.binding", "eq", "MISMATCH"), ("packageAssessment.context", "eq", "NOT_ASSESSABLE"), ("packageAssessment.reason", "eq", "PACKAGE_REQUEST_MISMATCH"))
add("SR-03/correct-version", CC+":185-186", macro="COMPLETE_CORE")
add("SR-04/omitted-limitation", CC+":197-200", ("packageAssessment.binding", "eq", "MATCH"), ("packageAssessment.context", "eq", "UNSATISFIED"), ("packageAssessment.contextFailure.missing", "includes", "limit-acquisition"))
add("SR-04/limitation-control", CC+":201", macro="COMPLETE_CORE")
add("SR-05/omitted-challenge", CC+":212-215", ("packageAssessment.binding", "eq", "MATCH"), ("packageAssessment.context", "eq", "UNSATISFIED"), ("packageAssessment.contextFailure.missing", "includes", "challenge-runtime"))
add("SR-05/history-control", CC+":216-218", (REQ, "includes", "review-observation"), macro="COMPLETE_CORE")
add("SR-05/omitted-observation", CC+":221-225", ("presentedDisclosureCheck.coverageStatus", "eq", "UNSATISFIED"), ("presentedDisclosureCheck.missingRecordIDs", "includes", "review-observation"))
# Lines 239-242 assert on the package manifest (issues supplied), not on assessment output; not transcribed.
add("SR-06/shared-source", CC+":238,243-247", ("disclosure.predecessorIssues[issueRef.recordID=challenge-runtime].inCurrentBasis", "eq", False),
    ("disclosure.predecessorIssues[issueRef.recordID=challenge-runtime].unresolvedChallenge", "eq", True), ("disclosure.flags", "includes", "UNRESOLVED_PREDECESSOR_CHALLENGE"), macro="COMPLETE_CORE")
add("SR-07/response-history", CC+":255-263", (REQ, "includes", "second-response"), macro="COMPLETE_CORE")
add("SR-08/disposition-history", CC+":273-279", (REQ, "includes", "challenge-runtime"), (REQ, "includes", "authorized-disposition"), macro="COMPLETE_CORE")
add("SR-09/stale-checkpoint", CC+":295-297", ("packageAssessment.binding", "eq", "MISMATCH"), ("packageAssessment.reason", "eq", "MANIFEST_checkpointBasis_MISMATCH"))
add("SR-09/current-checkpoint", CC+":298-299", (REQ, "includes", "new-basis-challenge"), macro="COMPLETE_CORE")
add("SR-09/historical-replay", CC+":300-301", (REQ, "excludes", "new-basis-challenge"), macro="COMPLETE_CORE")
add("SR-09/historical-control", CC+":285-294 (verifyNormal)", macro="COMPLETE_CORE")
add("SR-10/availability-control", CC+":307 (verifyNormal)", macro="COMPLETE_CORE")
add("SR-10/missing-bytes", CC+":310-314", (MAT+"[blobRef.ownerVersionRef.objectID=artifact-bashrc].status", "eq", "NOT_OBTAINED"), (MAT+"[*].status", "excludes", "HASH_MISMATCH"), ("procedure.status", "eq", "NOT_RUN"), macro="COMPLETE_CORE")
add("SR-11/unrelated-branch", CC+":332-337", (REQ, "excludes", "unrelated-branch"), (REQ, "excludes", "unrelated-branch-challenge"), (REQ, "includes", "limit-acquisition"), macro="COMPLETE_CORE")
add("SR-12/determinism-first", CC+":343-346", macro="COMPLETE_CORE")
add("SR-12/determinism-second", CC+":343-346", ("$canonical", "sameAsRow", "SR-12/determinism-first"), macro="COMPLETE_CORE")
add("SR-13/sr13-stale-package-assessment", EX+":51-60", ("disclosure.flags", "includes", "POST_BASIS_ISSUE_BEFORE_REQUEST"), ("disclosure.flags", "includes", "UNRESOLVED_CHALLENGE_EXCLUDED_BY_CHI"),
    ("disclosure.postBasisIssues[issueRef.recordID=sr13-late-challenge].timing", "eq", "AFTER_CHI_BEFORE_REQUEST"), ("disclosure.postBasisIssues[issueRef.recordID=sr13-late-challenge].statusAtKappa", "eq", "OPEN"),
    (REQ, "includes", "sr13-late-challenge"), macro="COMPLETE_EXT")
add("SR-13/sr13-fresh-package-assessment", EX+":65-67", ("disclosure.flags", "excludes", "POST_BASIS_ISSUE_BEFORE_REQUEST"), ("disclosure.flags", "excludes", "UNRESOLVED_CHALLENGE_EXCLUDED_BY_CHI"), macro="COMPLETE_EXT")
add("SR-14/sr14-v2-package-assessment", EX+":84-90", ("disclosure.flags", "includes", "UNRESOLVED_PREDECESSOR_CHALLENGE"),
    ("disclosure.predecessorIssues[issueRef.recordID=sr14-v1-challenge].statusAtKappa", "eq", "OPEN"), ("disclosure.predecessorIssues[issueRef.recordID=sr14-v1-challenge].inCurrentBasis", "eq", False),
    (REQ, "includes", "sr14-v1-challenge"), macro="COMPLETE_EXT")
add("SR-14/sr14-disposed-control", EX+":96-102", ("disclosure.flags", "excludes", "UNRESOLVED_PREDECESSOR_CHALLENGE"),
    ("disclosure.predecessorIssues[issueRef.recordID=sr14-v1-challenge].statusAtKappa", "eq", "ADDRESSED"), (REQ, "includes", "sr14-v1-challenge"), (REQ, "includes", "sr14-authorized-disposition"), macro="COMPLETE_EXT")
add("SR-13b/sr13b-current", EX+":116-122", ("disclosure.flags", "includes", "POST_REQUEST_BASIS_ISSUE_UNLINKED"),
    ("disclosure.postBasisIssues[issueRef.recordID=sr13b-unlinked-challenge].timing", "eq", "AFTER_REQUEST_THROUGH_KAPPA"), ("disclosure.postBasisIssues[issueRef.recordID=sr13b-unlinked-challenge].linkedToRequest", "eq", False),
    (REQ, "includes", "sr13b-unlinked-challenge"), macro="COMPLETE_EXT")
add("SR-13b/sr13b-omission", EX+":129-131", ("presentedDisclosureCheck.coverageStatus", "eq", "UNSATISFIED"), ("presentedDisclosureCheck.missingRecordIDs", "deepEqual", ["sr13b-unlinked-challenge"]), macro="COMPLETE_EXT")
add("SR-13b/sr13b-historical-control", EX+":134-137", (REQ, "excludes", "sr13b-unlinked-challenge"), ("disclosure.flags", "excludes", "POST_REQUEST_BASIS_ISSUE_UNLINKED"), macro="COMPLETE_EXT")
add("SR-14b/sr14b-v3-package-assessment", EX+":164-173", ("disclosure.flags", "includes", "UNRESOLVED_EARLIER_VERSION_CHALLENGE"),
    (REQ, "includes", "sr14b-finding-v2"), (REQ, "includes", "sr14b-v2-challenge"), (REQ, "excludes", "sr14b-unrelated-challenge"), macro="COMPLETE_EXT")
add("SR-16/sr16-prior-package-assessment", EX+":184", macro="COMPLETE_EXT")
add("SR-16/sr16-unresolved", EX+":197-209", ("disclosure.flags", "includes", "UNRESOLVED_PRIOR_REVIEW_CHALLENGE"),
    ("disclosure.priorReviews[requestRef.recordID=sr16-prior-request].historyInterpretation", "eq", "NOT_REEVALUATED_HISTORY"),
    (REQ, "includes", "sr16-prior-request"), (REQ, "includes", "sr16-prior-package"), (REQ, "includes", "sr16-prior-observation"), (REQ, "includes", "sr16-prior-review-challenge"), macro="COMPLETE_EXT")
for rid in ["sr16-prior-request", "sr16-prior-observation", "sr16-prior-review-challenge"]:
    add("SR-16/sr16-omission-" + rid, EX+":215-219", ("presentedDisclosureCheck.coverageStatus", "eq", "UNSATISFIED"), ("presentedDisclosureCheck.missingRecordIDs", "deepEqual", [rid]), macro="COMPLETE_EXT")
add("SR-16/sr16-disposed-control", EX+":225-230", ("disclosure.flags", "excludes", "UNRESOLVED_PRIOR_REVIEW_CHALLENGE"),
    (REQ, "includes", "sr16-authorized-disposition"), (REQ, "includes", "sr16-prior-review-challenge"), macro="COMPLETE_EXT")
doc = {"format": "LWFA_AUTHOR_REQUIREMENTS_1",
 "status": "TRANSCRIBED_FROM_KIT_V081_SUITE",
 "source": "Asersi penulis yang dibekukan pada rilis kit v0.8.1 (expectations.json bf50c919..., executableAssertions suite/core-cases.js dan suite/extensions.js). Ditranskripsi apa adanya; nomor baris adalah penunjuk, bukan kontrak.",
 "oracleStatus": "AUTHOR_EXPECTATIONS_NOT_INDEPENDENTLY_APPROVED (sama dengan status di kit). Ini bukan oracle independen.",
 "target": "Asersi dievaluasi pada output mentah T3 (assessResearchPackage). Asersi pada packageAssessment juga mengikat T2 karena T3 menyalin field T2 melalui whitelist.",
 "macros": {
  "COMPLETE_CORE": [["packageAssessment.binding","eq","MATCH"],["packageAssessment.context","eq","SATISFIED"],["disclosure.coverage.status","eq","SATISFIED"],["disclosure.creatorBinding.status","eq","BOUND"],["disclosure.authority.status","eq","CONSISTENT"]],
  "COMPLETE_EXT": [["format","eq","LWFA_RESEARCH_ASSESSMENT_070"],["packageAssessment.binding","eq","MATCH"],["packageAssessment.context","eq","SATISFIED"],["disclosure.coverage.status","eq","SATISFIED"],["disclosure.creatorBinding.status","eq","BOUND"],["disclosure.authority.status","eq","CONSISTENT"],["packageAssessment.materialResults","lengthGt",0],["packageAssessment.materialResults[*].status","allEq","HASH_MATCH"]]
 },
 "requirements": R}
print(len(R))
import sys; json.dump(doc, open(sys.argv[1], 'x'), indent=1, ensure_ascii=False)
