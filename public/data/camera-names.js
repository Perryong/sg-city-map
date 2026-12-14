// Location descriptions from LTA DataMall API User Guide v6.11 (30 Oct 2026), Annex G. https://datamall.lta.gov.sg/content/dam/datamall/datasets/LTA_DataMall_API_User_Guide.pdf
export const cameraNames = {
  "2701": "Woodlands Causeway (Towards Johor)",
  "2702": "Woodlands Checkpoint",
  "2704": "BKE (Woodlands Checkpoint) - Woodlands F/O",
  "4703": "Tuas Second Link",
  "4712": "AYE(Tuas) - Tuas Ave 8 Exit",
  "4713": "Tuas Checkpoint",
  "4798": "Sentosa Tower 1",
  "4799": "Sentosa Tower 2",
};

export function cameraTitle(id, names) {
  const name = names?.[String(id)];
  return name ? name : `Traffic camera ${id}`;
}
