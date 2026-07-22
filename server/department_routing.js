const { inferTags } = require("./keywordMatcher");
const { calculateScores } = require("./scorer");

async function determineDepartment(
  supabase,
  typeId,
  issueDescription,
) {
	// 1. Keyword Matching (Extract Tags)
	const tagIds = inferTags(issueDescription);

	// 2. Fetch Base Departments for the Selected Type
	const { data: eligibleDepts } = await supabase
		.from("tb_department_type")
		.select("department_id")
		.eq("type_id", typeId);

	const eligibleDeptIds = eligibleDepts?.map((d) => d.department_id) || [];

	// 3. Fetch Tag Weights for our inferred tags
	let tagWeights = [];

	if (tagIds.length) {
		const { data } = await supabase
			.from("tb_department_tag")
			.select("department_id, tag_id, weight")
			.in("tag_id", tagIds)
			.in("department_id", eligibleDeptIds); // Only check eligible departments

		tagWeights = data || [];

		console.log("Eligible Departments:", eligibleDeptIds);
		console.log("Matched Tags:", tagIds);
		console.log("Tag Weights:", tagWeights);
	}

	// 4. Calculate Scores
	const scores = calculateScores(eligibleDeptIds, tagWeights);

	let winningDept = null;
	let highestScore = 0;
	let totalScore = 0;

	for (const [deptId, score] of Object.entries(scores)) {
		totalScore += score;

		if (score > highestScore) {
			highestScore = score;
			winningDept = Number(deptId);
		}
	}

	const confidence =
		totalScore > 0 ? ((highestScore / totalScore) * 100).toFixed(2) : 0;

	return {
		winningDept,
		highestScore,
		confidence,
		tagIds,
	};

	
}

module.exports = {
	determineDepartment,
};
