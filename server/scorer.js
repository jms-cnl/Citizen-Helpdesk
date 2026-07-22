const MATCHED_BASE_SCORE = 50;

function calculateScores(eligibleDeptIds, tagWeights) {
  const scores = {};

  eligibleDeptIds.forEach((id) => {
    scores[id] = MATCHED_BASE_SCORE;
  });

  tagWeights.forEach((row) => {
    scores[row.department_id] =
      (scores[row.department_id] || 0) + row.weight;
  });

  return scores;
}

module.exports = {
  calculateScores,
};