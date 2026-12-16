import { CHALLENGE_LOST_TAG, CHALLENGE_WON_TAG, type FoodChallengeResult } from "@/lib/food-challenge/tags";

/**
 * What FloBama OS hands to GoHighLevel, and what Ben's workflow does after that.
 * Opportunities belong to the contact (`opportunities[]` on contact search:
 * id, pipeline_id, pipeline_stage_id). The OS records that link and adds the
 * result tag. It does not call the opportunities API and does not invent
 * pipeline or stage ids.
 */
const OPPORTUNITY_ASSOCIATION =
  "The opportunity is the contact's opportunity. Search returns opportunities[].id and opportunities[].pipeline_id on that contact. A Contact Tag workflow runs in the contact's context, so its opportunity action addresses opportunities for this contact. Filter that action to the challenge pipeline once Ben supplies the pipeline id. If the contact has more than one opportunity, the OS stores a null opportunity id and the count, and does not guess.";

export type FoodChallengePipelineHandoff = {
  result: FoodChallengeResult;
  tag: typeof CHALLENGE_WON_TAG | typeof CHALLENGE_LOST_TAG;
  osAction: "add_contact_tag";
  callsOpportunitiesApi: false;
  association: typeof OPPORTUNITY_ASSOCIATION;
  workflowTrigger: "Contact Tag";
  workflowFilterTag: typeof CHALLENGE_WON_TAG | typeof CHALLENGE_LOST_TAG;
  nextStep: "move_to_stage" | "unconfigured";
  stageName: "Challenge Lost" | null;
};

export function foodChallengePipelineHandoff(result: FoodChallengeResult): FoodChallengePipelineHandoff {
  if (result === "lost") {
    return {
      result,
      tag: CHALLENGE_LOST_TAG,
      osAction: "add_contact_tag",
      callsOpportunitiesApi: false,
      association: OPPORTUNITY_ASSOCIATION,
      workflowTrigger: "Contact Tag",
      workflowFilterTag: CHALLENGE_LOST_TAG,
      nextStep: "move_to_stage",
      stageName: "Challenge Lost",
    };
  }
  return {
    result,
    tag: CHALLENGE_WON_TAG,
    osAction: "add_contact_tag",
      callsOpportunitiesApi: false,
      association: OPPORTUNITY_ASSOCIATION,
      workflowTrigger: "Contact Tag",
      workflowFilterTag: CHALLENGE_WON_TAG,
    nextStep: "unconfigured",
    stageName: null,
  };
}

export function snapshotOpportunity(ids: readonly string[]) {
  const unique = [...new Set(ids.filter((id) => id.trim()))].slice(0, 100);
  return {
    ghlOpportunityId: unique.length === 1 ? unique[0]! : null,
    ghlOpportunityCount: unique.length,
  };
}
