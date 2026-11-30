# Grading rubric

Used by the cloud grader for spot-checks (`packages/core/src/spotcheck.ts`) and, optionally, by the Lab.

Each reply is graded against the shop details and the reply instructions:

- **correct**: every fact matches the details (prices, stock, sizes, delivery times, policies); nothing is invented.
- **complete**: it answers everything the message asks that the details can answer.
- **onPolicy**: it follows the reply instructions (for example, no refund promises).
- **tone**: tone and length fit the instructions.
- **score**, 1–5: 5 send as is; 4 small wording issue only; 3 one wrong or missing answer; 2 several problems; 1 wrong or harmful.

A reply **passes** with score 4 or more, correct and on-policy.

The Lab also measures a deterministic **facts hit rate**: the share of replies that contain every required fact listed for the message in `dataset/messages.json`.
