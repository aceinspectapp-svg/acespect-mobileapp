/** What someone types into a required box that does not apply to the job: "N/A", "None", "-". It says nothing in a report. */
export const saysNothing = (typed: string): boolean => /^(?:n\/?a|not applicable|none|nil|-+)\.?$/i.test(typed.trim());
