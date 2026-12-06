// Decide whether an owner may restore v1's original publish mechanism and rules.
export function rollbackMode(evidence){
  if(evidence?.v2TouchedProduction!==false||evidence?.allV2ClientsQuiesced!==true||
    evidence?.allPendingEditsReconciled!==true||evidence?.v1ArtifactVerified!==true||
    evidence?.originalRulesVerified!==true||evidence?.originalIndexesVerified!==true){
    return 'MAINTENANCE_AND_V2_RECOVERY';
  }
  return 'V1_REVERT_PERMITTED';
}
