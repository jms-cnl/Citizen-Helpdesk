import { COMPLAINT_TAG_KEYWORDS } from "./complaintTagKeywords.js";

export function inferTags(issueDescription) {
  const text = issueDescription.toLowerCase();

  const inferredTags = new Set();

  for (const mapping of COMPLAINT_TAG_KEYWORDS) {
    for (const keyword of mapping.keywords) {
      const regex = new RegExp(`\\b${keyword}\\b`, "i");

      if (regex.test(text)) {
        inferredTags.add(mapping.tag_id);
        break;
      }
    }
  }

  return Array.from(inferredTags);
}