// PROTOTYPE (#44): the Seasons under test. 27, 40 and 7 are the hardest (#39); 50 is the hardest the current
// domain can represent, used as the control that should validate end to end.
export const SEASONS = [
  { number: 27, page: "Survivor: Blood vs. Water" },
  { number: 40, page: "Survivor: Winners at War" },
  { number: 7, page: "Survivor: Pearl Islands" },
  { number: 50, page: "Survivor 50" },
] as const;
